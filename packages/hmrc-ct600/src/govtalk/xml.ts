/**
 * A small, strict XML reader for GovTalk messages, and an inclusive XML
 * canonicaliser (W3C Canonical XML 1.0, REC-xml-c14n-20010315, without
 * comments) over the tree it builds.
 *
 * HMRC's IRmark is a digest of the canonical form of the GovTalk Body
 * ("IRmark Generation: Step By Step Guide for Gateway Protocol based
 * services" v2.0, section 1.2), so the reader keeps exactly what C14N needs:
 * elements with their attributes and namespace declarations, text (entities
 * and CDATA resolved, line ends normalised to LF as XML 1.0 section 2.11
 * requires), processing instructions, and the source offsets of each element
 * so a caller can rewrite one element in place. Document type declarations are
 * refused: GovTalk messages never carry one, and resolving entities they
 * declare is out of scope.
 */

import { GovTalkParseError } from "./errors.js";

export interface XmlAttribute {
	/** Qualified name as written, `Type` or `xsi:type`. */
	name: string;
	value: string;
}

export interface XmlElement {
	type: "element";
	/** Qualified name as written. */
	name: string;
	prefix: string;
	localName: string;
	/** Attributes other than namespace declarations, in document order. */
	attributes: XmlAttribute[];
	/** Namespace declarations on this element: prefix (`""` for the default) to URI. */
	namespaceDeclarations: Map<string, string>;
	children: XmlNode[];
	parent: XmlElement | undefined;
	/** Offset of `<` of the start tag in the (line-end normalised) source. */
	start: number;
	/** Offset just after the `>` of the start tag. */
	startTagEnd: number;
	/** Offset of `<` of the end tag (equal to `startTagEnd` for an empty-element tag). */
	endTagStart: number;
	/** Offset just after the element. */
	end: number;
}

export interface XmlText {
	type: "text";
	value: string;
}

export interface XmlProcessingInstruction {
	type: "pi";
	target: string;
	data: string;
}

export interface XmlComment {
	type: "comment";
	value: string;
}

export type XmlNode = XmlElement | XmlText | XmlProcessingInstruction | XmlComment;

export interface XmlDocument {
	/** The source after line-end normalisation; element offsets index into it. */
	source: string;
	root: XmlElement;
}

const NAME_START = /[A-Za-z_:\u00C0-\uFFFF]/;
const NAME_CHAR = /[A-Za-z0-9_:.\-\u00B7\u00C0-\uFFFF]/;

/** XML 1.0 section 2.11: CRLF and lone CR become LF before parsing. */
export function normalizeLineEnds(xml: string): string {
	return xml.includes("\r") ? xml.replace(/\r\n?/g, "\n") : xml;
}

function decodeEntities(raw: string, at: number): string {
	if (!raw.includes("&")) return raw;
	return raw.replace(/&([^;&]*);?/g, (match, name: string, offset: number) => {
		if (!match.endsWith(";")) {
			throw new GovTalkParseError(
				`Unterminated entity reference at offset ${at + offset}`,
			);
		}
		switch (name) {
			case "lt":
				return "<";
			case "gt":
				return ">";
			case "amp":
				return "&";
			case "quot":
				return '"';
			case "apos":
				return "'";
		}
		const hex = /^#x([0-9A-Fa-f]+)$/.exec(name);
		const dec = /^#([0-9]+)$/.exec(name);
		const code = hex?.[1]
			? Number.parseInt(hex[1], 16)
			: dec?.[1]
				? Number.parseInt(dec[1], 10)
				: undefined;
		if (code === undefined || code > 0x10ffff) {
			throw new GovTalkParseError(
				`Unknown entity &${name}; at offset ${at + offset}`,
			);
		}
		return String.fromCodePoint(code);
	});
}

function splitName(name: string): { prefix: string; localName: string } {
	const colon = name.indexOf(":");
	return colon === -1
		? { prefix: "", localName: name }
		: { prefix: name.slice(0, colon), localName: name.slice(colon + 1) };
}

/** Parses an XML document. Throws `GovTalkParseError` on anything malformed. */
export function parseXml(input: string): XmlDocument {
	const source = normalizeLineEnds(
		input.charCodeAt(0) === 0xfeff ? input.slice(1) : input,
	);
	let pos = 0;
	let root: XmlElement | undefined;
	const stack: XmlElement[] = [];

	const fail = (message: string): never => {
		throw new GovTalkParseError(`${message} at offset ${pos}`);
	};
	const readName = (): string => {
		const begin = pos;
		if (!NAME_START.test(source[pos] ?? "")) fail("Expected a name");
		pos++;
		while (pos < source.length && NAME_CHAR.test(source[pos] ?? "")) pos++;
		return source.slice(begin, pos);
	};
	const skipSpace = (): void => {
		while (pos < source.length && /\s/.test(source[pos] ?? "")) pos++;
	};
	const append = (node: XmlNode): void => {
		const parent = stack[stack.length - 1];
		if (parent) parent.children.push(node);
		else if (node.type === "text" && node.value.trim() !== "")
			fail("Text outside the root element");
	};

	while (pos < source.length) {
		const lt = source.indexOf("<", pos);
		if (lt === -1) {
			append({ type: "text", value: decodeEntities(source.slice(pos), pos) });
			break;
		}
		if (lt > pos)
			append({ type: "text", value: decodeEntities(source.slice(pos, lt), pos) });
		pos = lt;
		if (source.startsWith("<!--", pos)) {
			const close = source.indexOf("-->", pos + 4);
			if (close === -1) fail("Unterminated comment");
			append({ type: "comment", value: source.slice(pos + 4, close) });
			pos = close + 3;
		} else if (source.startsWith("<![CDATA[", pos)) {
			if (stack.length === 0) fail("CDATA outside the root element");
			const close = source.indexOf("]]>", pos + 9);
			if (close === -1) fail("Unterminated CDATA section");
			append({ type: "text", value: source.slice(pos + 9, close) });
			pos = close + 3;
		} else if (source.startsWith("<!", pos)) {
			fail("Document type declarations are not supported");
		} else if (source.startsWith("<?", pos)) {
			const close = source.indexOf("?>", pos + 2);
			if (close === -1) fail("Unterminated processing instruction");
			pos += 2;
			const target = readName();
			const data = source.slice(pos, close).replace(/^\s+/, "");
			pos = close + 2;
			if (target.toLowerCase() === "xml") {
				if (root || stack.length > 0 || lt !== 0)
					fail("Misplaced XML declaration");
			} else {
				append({ type: "pi", target, data });
			}
		} else if (source.startsWith("</", pos)) {
			pos += 2;
			const name = readName();
			skipSpace();
			if (source[pos] !== ">") fail("Malformed end tag");
			const open = stack.pop();
			if (!open || open.name !== name) fail(`Mismatched end tag </${name}>`);
			if (open) {
				open.endTagStart = lt;
				open.end = pos + 1;
			}
			pos++;
		} else {
			pos++;
			const name = readName();
			if (stack.length === 0 && root) fail("More than one root element");
			const { prefix, localName } = splitName(name);
			const element: XmlElement = {
				type: "element",
				name,
				prefix,
				localName,
				attributes: [],
				namespaceDeclarations: new Map(),
				children: [],
				parent: stack[stack.length - 1],
				start: lt,
				startTagEnd: 0,
				endTagStart: 0,
				end: 0,
			};
			const seen = new Set<string>();
			for (;;) {
				const before = pos;
				skipSpace();
				if (source.startsWith("/>", pos) || source[pos] === ">") break;
				if (pos === before) fail("Expected whitespace before an attribute");
				const attributeName = readName();
				skipSpace();
				if (source[pos] !== "=") fail("Expected = after an attribute name");
				pos++;
				skipSpace();
				const quote = source[pos];
				if (quote !== '"' && quote !== "'")
					fail("Expected a quoted attribute value");
				const close = source.indexOf(quote ?? '"', pos + 1);
				if (close === -1) fail("Unterminated attribute value");
				const literal = source.slice(pos + 1, close);
				if (literal.includes("<")) fail("< in an attribute value");
				// Attribute-value normalisation for CDATA attributes (XML 1.0 3.3.3):
				// literal whitespace characters become spaces; character references keep theirs.
				const value = decodeEntities(literal.replace(/[\t\n]/g, " "), pos + 1);
				pos = close + 1;
				if (seen.has(attributeName))
					fail(`Duplicate attribute ${attributeName}`);
				seen.add(attributeName);
				if (attributeName === "xmlns")
					element.namespaceDeclarations.set("", value);
				else if (attributeName.startsWith("xmlns:"))
					element.namespaceDeclarations.set(attributeName.slice(6), value);
				else element.attributes.push({ name: attributeName, value });
			}
			const selfClosing = source[pos] === "/";
			pos += selfClosing ? 2 : 1;
			element.startTagEnd = pos;
			append(element);
			if (!root) root = element;
			if (selfClosing) {
				element.endTagStart = pos;
				element.end = pos;
			} else {
				stack.push(element);
			}
		}
	}
	if (stack.length > 0) fail(`Unclosed element <${stack[stack.length - 1]?.name}>`);
	if (!root) throw new GovTalkParseError("No root element");
	return { source, root };
}

/** The namespace URI a prefix (`""` for the default) resolves to on `element`. */
export function lookupNamespace(
	element: XmlElement | undefined,
	prefix: string,
): string | undefined {
	if (prefix === "xml") return "http://www.w3.org/XML/1998/namespace";
	for (let e = element; e; e = e.parent) {
		const uri = e.namespaceDeclarations.get(prefix);
		if (uri !== undefined) return uri;
	}
	return undefined;
}

/** Every namespace in scope on `element`, prefix to URI (an undeclared default is absent). */
function inScopeNamespaces(element: XmlElement): Map<string, string> {
	const chain: XmlElement[] = [];
	for (let e: XmlElement | undefined = element; e; e = e.parent) chain.unshift(e);
	const scope = new Map<string, string>();
	for (const e of chain)
		for (const [prefix, uri] of e.namespaceDeclarations) scope.set(prefix, uri);
	return scope;
}

/** The element's namespace URI. */
export function namespaceOf(element: XmlElement): string {
	return lookupNamespace(element, element.prefix) ?? "";
}

/** Child elements, optionally filtered by local name and namespace URI. */
export function childElements(
	element: XmlElement,
	localName?: string,
	namespace?: string,
): XmlElement[] {
	return element.children.filter(
		(child): child is XmlElement =>
			child.type === "element" &&
			(localName === undefined || child.localName === localName) &&
			(namespace === undefined || namespaceOf(child) === namespace),
	);
}

/** Concatenated text content. */
export function textContent(node: XmlNode): string {
	if (node.type === "text") return node.value;
	if (node.type !== "element") return "";
	return node.children.map(textContent).join("");
}

const escapeText = (value: string): string =>
	value.replace(/[&<>\r]/g, (c) =>
		c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : "&#xD;",
	);

const escapeAttribute = (value: string): string =>
	value.replace(/[&<"\t\n\r]/g, (c) =>
		c === "&"
			? "&amp;"
			: c === "<"
				? "&lt;"
				: c === '"'
					? "&quot;"
					: c === "\t"
						? "&#x9;"
						: c === "\n"
							? "&#xA;"
							: "&#xD;",
	);

const compareCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Canonical XML 1.0 (inclusive, without comments) of the subtree rooted at
 * `apex`, as the document subset that subtree forms: the apex carries every
 * namespace declaration in scope (inherited from its ancestors) and the
 * `xml:` attributes it inherits. Elements for which `exclude` returns true
 * are left out with their subtrees; the text around them stays.
 */
export function canonicalize(
	apex: XmlElement,
	exclude?: (element: XmlElement) => boolean,
): string {
	const out: string[] = [];

	const render = (
		element: XmlElement,
		parentScope: Map<string, string>,
		isApex: boolean,
	): void => {
		const scope = isApex ? inScopeNamespaces(element) : new Map(parentScope);
		if (!isApex)
			for (const [prefix, uri] of element.namespaceDeclarations)
				scope.set(prefix, uri);

		const namespaces: [string, string][] = [];
		for (const [prefix, uri] of scope) {
			if (prefix === "xml") continue;
			const inherited = isApex ? undefined : parentScope.get(prefix);
			if (prefix === "") {
				// xmlns="" is output only to undeclare a non-empty default in the parent.
				if (uri === "" && (inherited ?? "") === "") continue;
				if (uri !== "" && inherited === uri) continue;
			} else if (inherited === uri) continue;
			namespaces.push([prefix, uri]);
		}
		namespaces.sort((a, b) => compareCodeUnits(a[0], b[0]));

		const attributes = element.attributes.map((attribute) => {
			const { prefix, localName } = splitName(attribute.name);
			const uri = prefix === "" ? "" : lookupNamespace(element, prefix);
			if (uri === undefined)
				throw new GovTalkParseError(
					`Undeclared prefix on attribute ${attribute.name}`,
				);
			return { ...attribute, uri, localName };
		});
		if (isApex) {
			// Inclusive C14N section 2.4: a document subset's apex inherits xml:* attributes.
			for (let e = element.parent; e; e = e.parent) {
				for (const attribute of e.attributes) {
					if (!attribute.name.startsWith("xml:")) continue;
					if (attributes.some((a) => a.name === attribute.name)) continue;
					attributes.push({
						...attribute,
						uri: "http://www.w3.org/XML/1998/namespace",
						localName: attribute.name.slice(4),
					});
				}
			}
		}
		attributes.sort(
			(a, b) =>
				compareCodeUnits(a.uri, b.uri) ||
				compareCodeUnits(a.localName, b.localName),
		);

		out.push("<", element.name);
		for (const [prefix, uri] of namespaces) {
			out.push(
				prefix === "" ? " xmlns" : ` xmlns:${prefix}`,
				'="',
				escapeAttribute(uri),
				'"',
			);
		}
		for (const attribute of attributes)
			out.push(" ", attribute.name, '="', escapeAttribute(attribute.value), '"');
		out.push(">");
		for (const child of element.children) {
			if (child.type === "text") out.push(escapeText(child.value));
			else if (child.type === "pi")
				out.push("<?", child.target, child.data ? ` ${child.data}` : "", "?>");
			else if (child.type === "element" && !exclude?.(child))
				render(child, scope, false);
		}
		out.push("</", element.name, ">");
	};

	render(apex, new Map(), true);
	return out.join("");
}
