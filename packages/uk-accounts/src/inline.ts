import { XMLParser, XMLValidator } from "fast-xml-parser";
import { UkIxbrlReadError } from "./errors.js";

export const XBRLI = "http://www.xbrl.org/2003/instance";
export const XBRLDI = "http://xbrl.org/2006/xbrldi";
export const ISO4217 = "http://www.xbrl.org/2003/iso4217";
/** Inline XBRL 1.1, and 1.0, which older filing software still writes. */
export const IX = new Set([
	"http://www.xbrl.org/2013/inlineXBRL",
	"http://www.xbrl.org/2008/inlineXBRL",
]);
export const XSI = "http://www.w3.org/2001/XMLSchema-instance";
export const FRC = /^https?:\/\/xbrl\.frc\.org\.uk\//;

/**
 * Members that only say "as originally filed": a fact carrying one is read
 * without it. A fact carrying any other member of these dimensions (a
 * revision, a previously stated amount) is a restatement, not the period's
 * figure, and is not read.
 */
export const NEUTRAL_MEMBERS: Readonly<Record<string, string>> = {
	OriginalRevisedDataDimension: "Original",
};
export const RESTATEMENT_DIMENSIONS = new Set([
	"OriginalRevisedDataDimension",
	"RestatementsFirstTimeAdoptionDimension",
]);

type Node = Record<string, unknown>;

export interface Element {
	uri: string | undefined;
	local: string;
	attributes: Record<string, string>;
	children: Node[];
	scope: Map<string, string>;
}

export interface Context {
	period: { instant: string } | { start: string; end: string } | undefined;
	dimensions: Record<string, string>;
	typed: boolean;
}

const parser = new XMLParser({
	preserveOrder: true,
	ignoreAttributes: false,
	attributeNamePrefix: "",
	parseTagValue: false,
	parseAttributeValue: false,
	trimValues: false,
	processEntities: true,
	htmlEntities: true,
	ignoreDeclaration: true,
	ignorePiTags: true,
	commentPropName: "#comment",
});

const localOf = (qname: string) => qname.slice(qname.indexOf(":") + 1);
export const prefixOf = (qname: string) =>
	qname.includes(":") ? qname.slice(0, qname.indexOf(":")) : "";

function tagOf(node: Node): string | undefined {
	return Object.keys(node).find((key) => key !== ":@");
}

function attributesOf(node: Node): Record<string, string> {
	const raw = node[":@"];
	const out: Record<string, string> = {};
	if (raw && typeof raw === "object") {
		for (const [key, value] of Object.entries(raw))
			if (typeof value === "string") out[key] = value;
	}
	return out;
}

/** Walk every element in document order with its in-scope namespaces. */
function* walk(nodes: Node[], scope: Map<string, string>): Generator<Element> {
	for (const node of nodes) {
		const tag = tagOf(node);
		if (!tag || tag === "#text" || tag === "#comment") continue;
		const attributes = attributesOf(node);
		let inner = scope;
		for (const [name, value] of Object.entries(attributes)) {
			if (name === "xmlns" || name.startsWith("xmlns:")) {
				if (inner === scope) inner = new Map(scope);
				inner.set(name === "xmlns" ? "" : name.slice(6), value);
			}
		}
		const children = Array.isArray(node[tag]) ? (node[tag] as Node[]) : [];
		const element: Element = {
			uri: inner.get(prefixOf(tag)),
			local: localOf(tag),
			attributes,
			children,
			scope: inner,
		};
		yield element;
		yield* walk(children, inner);
	}
}

export function textOf(nodes: Node[]): string {
	let out = "";
	for (const node of nodes) {
		const tag = tagOf(node);
		if (tag === "#text") out += String(node["#text"] ?? "");
		else if (tag && tag !== "#comment" && Array.isArray(node[tag]))
			out += textOf(node[tag] as Node[]);
	}
	return out;
}

export function resolve(
	qname: string,
	scope: Map<string, string>,
): { uri: string | undefined; local: string } {
	const trimmed = qname.trim();
	return { uri: scope.get(prefixOf(trimmed)), local: localOf(trimmed) };
}

/**
 * Parse a displayed number with its ixt format into a decimal string
 * (digits with an optional fraction). Transformation registries 1 to 4.
 * Returns undefined for a format this reader does not know.
 */
export function parseDisplayed(
	text: string,
	format: string | undefined,
): string | undefined {
	const kind = (format ? localOf(format) : "").toLowerCase().replaceAll("-", "");
	const compact = text.replace(/[\s\u00a0]/g, "");
	if (kind === "zerodash" || kind === "numdash" || kind === "fixedzero") return "0";
	let digits: string;
	if (kind === "") digits = compact;
	else if (["numdotdecimal", "numcommadot", "numspacedot"].includes(kind)) {
		digits = compact.replace(/[,' ]/g, "");
	} else if (["numcommadecimal", "numdotcomma", "numspacecomma"].includes(kind)) {
		digits = compact.replace(/[.' ]/g, "").replace(",", ".");
	} else {
		return undefined;
	}
	return /^\d+(\.\d+)?$/.test(digits)
		? digits
		: /^\.\d+$/.test(digits)
			? `0${digits}`
			: undefined;
}

/**
 * A decimal string times 10^(scale + 2) as integer pence. Values finer than
 * a penny round half away from zero; monetary facts in filings are pounds or
 * pence, so this only ever touches a scaled figure's float noise.
 */
export function toPence(decimal: string, scale: number): number {
	const [whole = "0", fraction = ""] = decimal.split(".");
	const shift = scale + 2;
	const digits = whole + fraction;
	const point = whole.length + shift;
	let integer: string;
	let rest: string;
	if (point >= digits.length) {
		integer = digits + "0".repeat(point - digits.length);
		rest = "";
	} else if (point <= 0) {
		integer = "0";
		rest = "0".repeat(-point) + digits;
	} else {
		integer = digits.slice(0, point);
		rest = digits.slice(point);
	}
	let value = BigInt(integer || "0");
	if (rest !== "" && Number(rest[0]) >= 5) value += 1n;
	if (value > BigInt(Number.MAX_SAFE_INTEGER))
		throw new UkIxbrlReadError(`${decimal} is too large to hold in pence`);
	return Number(value);
}

export interface InlineFact {
	kind: "nonFraction" | "nonNumeric";
	/** Namespace URI and local name of the concept. */
	uri: string | undefined;
	local: string;
	contextRef: string;
	unitRef: string | undefined;
	attributes: Record<string, string>;
	nil: boolean;
	/** Text content, nested elements included. */
	text: string;
}

export interface InlineDocument {
	contexts: Map<
		string,
		Context & { identifier: { scheme: string; value: string } | undefined }
	>;
	/** Unit id to whether it is a single ISO 4217 currency. */
	units: Map<string, boolean>;
	facts: InlineFact[];
	/** Every element, in document order, for the document checks. */
	elements: Element[];
}

/** Parse an inline XBRL document into its contexts, units and facts. Throws on malformed XML. */
export function parseInlineDocument(xhtml: string): InlineDocument {
	const valid = XMLValidator.validate(xhtml);
	if (valid !== true) {
		throw new UkIxbrlReadError(
			`Not well-formed XML: ${valid.err.msg} (line ${valid.err.line})`,
		);
	}
	const tree = parser.parse(xhtml) as Node[];
	const contexts: InlineDocument["contexts"] = new Map();
	const units = new Map<string, boolean>();
	const facts: InlineFact[] = [];
	const elements: Element[] = [];
	for (const element of walk(
		tree,
		new Map([["xml", "http://www.w3.org/XML/1998/namespace"]]),
	)) {
		elements.push(element);
		if (element.uri === XBRLI && element.local === "context") {
			const id = element.attributes["id"];
			if (!id) continue;
			const context: Context & {
				identifier: { scheme: string; value: string } | undefined;
			} = {
				period: undefined,
				dimensions: {},
				typed: false,
				identifier: undefined,
			};
			let instant: string | undefined;
			let start: string | undefined;
			let end: string | undefined;
			for (const child of walk(element.children, element.scope)) {
				if (child.uri === XBRLI && child.local === "identifier") {
					context.identifier = {
						scheme: child.attributes["scheme"] ?? "",
						value: textOf(child.children).trim(),
					};
				}
				if (child.uri === XBRLI && child.local === "instant")
					instant = textOf(child.children).trim().slice(0, 10);
				if (child.uri === XBRLI && child.local === "startDate")
					start = textOf(child.children).trim().slice(0, 10);
				if (child.uri === XBRLI && child.local === "endDate")
					end = textOf(child.children).trim().slice(0, 10);
				if (child.uri === XBRLDI && child.local === "explicitMember") {
					const dimension = resolve(
						child.attributes["dimension"] ?? "",
						child.scope,
					).local;
					context.dimensions[dimension] = resolve(
						textOf(child.children),
						child.scope,
					).local;
				}
				if (child.uri === XBRLDI && child.local === "typedMember")
					context.typed = true;
			}
			if (instant) context.period = { instant };
			else if (start && end) context.period = { start, end };
			contexts.set(id, context);
		} else if (element.uri === XBRLI && element.local === "unit") {
			const id = element.attributes["id"];
			if (!id) continue;
			const measures = [...walk(element.children, element.scope)].filter(
				(child) => child.uri === XBRLI && child.local === "measure",
			);
			const only = measures.length === 1 ? measures[0] : undefined;
			units.set(
				id,
				only !== undefined &&
					resolve(textOf(only.children), only.scope).uri === ISO4217,
			);
		} else if (
			element.uri !== undefined &&
			IX.has(element.uri) &&
			(element.local === "nonFraction" || element.local === "nonNumeric")
		) {
			const { uri, local } = resolve(
				element.attributes["name"] ?? "",
				element.scope,
			);
			const nil = Object.entries(element.attributes).some(
				([key, value]) =>
					key.endsWith(":nil") &&
					element.scope.get(prefixOf(key)) === XSI &&
					value.trim() === "true",
			);
			facts.push({
				kind: element.local === "nonFraction" ? "nonFraction" : "nonNumeric",
				uri,
				local,
				contextRef: element.attributes["contextRef"] ?? "",
				unitRef: element.attributes["unitRef"],
				attributes: element.attributes,
				nil,
				text: textOf(element.children),
			});
		}
	}
	return { contexts, units, facts, elements };
}
