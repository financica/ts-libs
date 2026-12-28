import { createHash } from "node:crypto";
import { GovTalkParseError } from "./errors.js";
import {
	canonicalize,
	childElements,
	namespaceOf,
	normalizeLineEnds,
	parseXml,
	type XmlDocument,
	type XmlElement,
} from "./xml.js";

/** The GovTalk envelope namespace (GovTalk Envelope 2.0). */
export const GOVTALK_NAMESPACE = "http://www.govtalk.gov.uk/CM/envelope";

export interface IRmark {
	/** Base64 of the SHA-1 digest (28 characters): the value submitted in `<IRmark Type="generic">`. */
	base64: string;
	/** Base32 (RFC 4648) of the digest (32 upper-case characters): the form shown and printed for the user. */
	base32: string;
}

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** RFC 4648 base32, with `=` padding. */
export function base32Encode(bytes: Uint8Array): string {
	let out = "";
	let buffer = 0;
	let bits = 0;
	for (const byte of bytes) {
		buffer = (buffer << 8) | byte;
		bits += 8;
		while (bits >= 5) {
			out += BASE32_ALPHABET[(buffer >>> (bits - 5)) & 31];
			bits -= 5;
		}
		buffer &= (1 << bits) - 1;
	}
	if (bits > 0) out += BASE32_ALPHABET[(buffer << (5 - bits)) & 31];
	while (out.length % 8 !== 0) out += "=";
	return out;
}

/** The GovTalk Body and, inside it, the IRmark element (if any) of a parsed message. */
function locate(doc: XmlDocument): {
	body: XmlElement;
	irmark: XmlElement | undefined;
} {
	const { root } = doc;
	if (
		root.localName !== "GovTalkMessage" ||
		namespaceOf(root) !== GOVTALK_NAMESPACE
	) {
		throw new GovTalkParseError(
			"Not a GovTalkMessage in the GovTalk envelope namespace",
		);
	}
	const body = childElements(root, "Body", GOVTALK_NAMESPACE)[0];
	if (!body) throw new GovTalkParseError("The GovTalkMessage has no Body");
	// HMRC's IRmark receipt names the excluded node by local names:
	// /GovTalkMessage/Body/*[name()='IRenvelope']/*[name()='IRheader']/*[name()='IRmark'].
	const envelope = childElements(body, "IRenvelope")[0];
	const header = envelope ? childElements(envelope, "IRheader")[0] : undefined;
	const marks = header ? childElements(header, "IRmark") : [];
	if (marks.length > 1)
		throw new GovTalkParseError("The IRheader has more than one IRmark");
	return { body, irmark: marks[0] };
}

/** The canonical form of the Body the IRmark digests, IRmark element removed. */
export function irmarkCanonicalBody(govTalkMessageXml: string): string {
	const doc = parseXml(govTalkMessageXml);
	const { body, irmark } = locate(doc);
	return canonicalize(body, (element) => element === irmark);
}

/**
 * Computes the IRmark of a GovTalk message, per HMRC's "Generic IRmark
 * specification" v1.2 and "IRmark Generation: Step By Step Guide for Gateway
 * Protocol based services" v2.0:
 *
 * 1. take the `<Body>` element, inheriting every namespace declared on
 *    `<GovTalkMessage>` (so the canonical Body carries
 *    `xmlns="http://www.govtalk.gov.uk/CM/envelope"`);
 * 2. remove the `<IRmark>` element of `IRenvelope/IRheader`, keeping the white
 *    space around it;
 * 3. canonicalise with Canonical XML 1.0 (REC-xml-c14n-20010315), without
 *    comments (step-by-step guide section 2.3: the algorithm is not
 *    "WithComments"; section 2.2: keep comments out of the Body, which for
 *    CT means base64-encoding the iXBRL attachments);
 * 4. SHA-1 the UTF-8 bytes; base64 is submitted, base32 is shown to the user.
 *
 * The digest does not depend on what the IRmark element holds, so a message
 * with an empty placeholder and the signed message give the same IRmark.
 */
export function computeIRmark(govTalkMessageXml: string): IRmark {
	const canonical = irmarkCanonicalBody(govTalkMessageXml);
	const digest = createHash("sha1").update(canonical, "utf8").digest();
	return { base64: digest.toString("base64"), base32: base32Encode(digest) };
}

/**
 * Returns the message with the content of its `IRenvelope/IRheader/IRmark`
 * element set to the computed IRmark (base64). The element must already be
 * present at its schema position (after `Manifest`, before `Sender` in the CT
 * IRheader, CT-2014-v1-994.xsd); an empty or self-closing placeholder such as
 * `<IRmark Type="generic"/>` is filled in. Line ends are normalised to LF, as
 * any XML processor would read them; nothing else in the message changes.
 */
export function withIRmark(govTalkMessageXml: string): string {
	const source = normalizeLineEnds(govTalkMessageXml);
	const doc = parseXml(source);
	const { irmark } = locate(doc);
	if (!irmark)
		throw new GovTalkParseError(
			"The message has no IRenvelope/IRheader/IRmark element to fill",
		);
	const { base64 } = computeIRmark(source);
	const selfClosing =
		irmark.endTagStart === irmark.startTagEnd &&
		source.slice(irmark.start, irmark.startTagEnd).endsWith("/>");
	const startTag = selfClosing
		? `${source.slice(irmark.start, irmark.startTagEnd - 2).replace(/\s+$/, "")}>`
		: source.slice(irmark.start, irmark.startTagEnd);
	return `${source.slice(0, irmark.start)}${startTag}${base64}</${irmark.name}>${source.slice(irmark.end)}`;
}
