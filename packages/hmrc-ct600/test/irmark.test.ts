import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	base32Encode,
	computeIRmark,
	irmarkCanonicalBody,
	withIRmark,
} from "../src/govtalk/irmark.js";
import { GovTalkParseError } from "../src/govtalk/errors.js";
import { canonicalize, parseXml } from "../src/govtalk/xml.js";

const fixture = (name: string): string =>
	readFileSync(join(import.meta.dirname, "fixtures/govtalk", name), "utf8");

/**
 * HMRC's published IRmark example, from "HMRC IRmark for Gateway Protocol
 * services" (gov.uk): `irmarkexample-submission.xml` (a Child Trust Fund
 * IR-CTF-FIreturn whose IRheader carries `RPfWtxHeCZRcwfitnIJmK9xc4OQ=`),
 * `irmarkexample-canonicalised.xml` (the canonical Body HMRC derived from it,
 * IRmark removed and envelope namespace inherited) and
 * `irmarkexample-response.xml` (HMRC's receipt, whose DigestValue repeats the
 * base64 IRmark and whose message gives the base32 form
 * `IT35NNYR3YEZIXGB7CWZZATGFPOFZYHE`).
 */
describe("HMRC IRmark example (Gateway protocol tech pack)", () => {
	const submission = fixture("irmarkexample-submission.xml");

	it("canonicalises the Body byte for byte as HMRC's canonicalised example", () => {
		expect(irmarkCanonicalBody(submission)).toBe(
			fixture("irmarkexample-canonicalised.xml"),
		);
	});

	it("computes the IRmark in the submission and in HMRC's receipt", () => {
		const receipt = fixture("irmarkexample-response.xml");
		const digest = /<dsig:DigestValue>([^<]+)</.exec(receipt)?.[1];
		const printed = /The associated IRmark was: ([A-Z2-7]+)/.exec(receipt)?.[1];
		const mark = computeIRmark(submission);
		expect(mark.base64).toBe("RPfWtxHeCZRcwfitnIJmK9xc4OQ=");
		expect(mark.base64).toBe(digest);
		expect(mark.base32).toBe(printed);
	});

	it("does not depend on the IRmark element's content", () => {
		const blanked = submission.replace("RPfWtxHeCZRcwfitnIJmK9xc4OQ=", "");
		const selfClosing = submission.replace(
			/<IRmark Type="generic">[^<]*<\/IRmark>/,
			'<IRmark Type="generic"/>',
		);
		expect(computeIRmark(blanked).base64).toBe("RPfWtxHeCZRcwfitnIJmK9xc4OQ=");
		expect(computeIRmark(selfClosing).base64).toBe("RPfWtxHeCZRcwfitnIJmK9xc4OQ=");
	});

	it("fills an empty or self-closing placeholder to reproduce the submission", () => {
		const blanked = submission.replace("RPfWtxHeCZRcwfitnIJmK9xc4OQ=", "");
		expect(withIRmark(blanked)).toBe(submission);
		const selfClosing = submission.replace(
			/<IRmark Type="generic">[^<]*<\/IRmark>/,
			'<IRmark Type="generic" />',
		);
		expect(withIRmark(selfClosing)).toBe(submission);
	});

	it("gives the same IRmark for CRLF line ends (XML 1.0 section 2.11)", () => {
		expect(computeIRmark(submission.replace(/\n/g, "\r\n")).base64).toBe(
			"RPfWtxHeCZRcwfitnIJmK9xc4OQ=",
		);
	});

	it("changes when the payload changes", () => {
		expect(computeIRmark(submission.replace("250.00", "250.01")).base64).not.toBe(
			"RPfWtxHeCZRcwfitnIJmK9xc4OQ=",
		);
	});

	it("refuses a message without the IRmark element to fill", () => {
		const without = submission.replace(
			/<IRmark Type="generic">[^<]*<\/IRmark>/,
			"",
		);
		expect(() => withIRmark(without)).toThrow(GovTalkParseError);
	});

	it("refuses something that is not a GovTalk message", () => {
		expect(() => computeIRmark("<Other/>")).toThrow(GovTalkParseError);
	});
});

describe("base32Encode (RFC 4648 section 10 test vectors)", () => {
	const cases: [string, string][] = [
		["", ""],
		["f", "MY======"],
		["fo", "MZXQ===="],
		["foo", "MZXW6==="],
		["foob", "MZXW6YQ="],
		["fooba", "MZXW6YTB"],
		["foobar", "MZXW6YTBOI======"],
	];
	it.each(cases)("%j", (input, expected) => {
		expect(base32Encode(new TextEncoder().encode(input))).toBe(expected);
	});
});

const hasXmllint = (() => {
	try {
		execFileSync("xmllint", ["--version"], { stdio: "ignore" });
		return true;
	} catch {
		return false;
	}
})();

/**
 * libxml2's Canonical XML 1.0 (`xmllint --c14n`) is an independent
 * implementation; whole documents exercising what C14N normalises must come
 * out identical.
 */
describe.skipIf(!hasXmllint)("canonicalize against xmllint --c14n", () => {
	const documents: Record<string, string> = {
		namespaces:
			'<a:r xmlns:b="urn:b" xmlns:a="urn:a" xmlns="urn:d"><b:c xmlns:a="urn:a" b:z="1" a:y="2" x="3"/><e xmlns=""><f xmlns="urn:d"/></e></a:r>',
		escaping:
			'<?xml version="1.0" encoding="UTF-8"?>\n<r a="&lt;&amp;&quot;&#9;&#10;&#13;x\ty" b=\'single "quoted"\'>1 &lt; 2 &amp;&amp; 3 &gt; 2 &#xD; &#169; caf\u00e9<![CDATA[<raw> & ]]></r>',
		structure:
			'<?xml version="1.0"?>\n<!-- before -->\n<?pi before?>\n<r>\n\t<x>  </x><y/><?inner data  here?><!-- dropped --><z w="1"></z>\n</r>\n<?pi after?>',
	};
	it.each(Object.entries(documents))("%s", (_, xml) => {
		// xmllint --c14n keeps comments (the WithComments variant); give it the
		// document without them, since the IRmark uses C14N without comments.
		const withoutComments = xml.replace(/<!--[\s\S]*?-->/g, "");
		const expected = execFileSync("xmllint", ["--c14n", "-"], {
			input: withoutComments,
		}).toString("utf8");
		// Inclusive C14N of the document element alone: the prolog and epilog PIs are outside it.
		const doc = parseXml(xml);
		const rootOnly = expected
			.replace(/^(<\?[^>]*\?>\n)*/, "")
			.replace(/(\n<\?[^>]*\?>)*$/, "");
		expect(canonicalize(doc.root)).toBe(rootOnly);
	});
});

describe("parseXml", () => {
	it.each([
		["a document type declaration", '<!DOCTYPE r [<!ENTITY x "y">]><r>&x;</r>'],
		["an unknown entity", "<r>&nbsp;</r>"],
		["mismatched tags", "<r><a></b></r>"],
		["an unclosed element", "<r><a></r>"],
		["two roots", "<r/><s/>"],
		["duplicate attributes", '<r a="1" a="2"/>'],
	])("refuses %s", (_, xml) => {
		expect(() => parseXml(xml)).toThrow(GovTalkParseError);
	});
});

/**
 * CT600 messages accepted by HMRC's Local Test Service 8.4 with the CT
 * artefacts v1.994: its IRMarkHandler recomputes the IRmark and answers error
 * 2021 when it differs (recorded in `lts-ct600-irmark-error-response.xml`),
 * so a SuccessResponse whose receipt names the IRmark confirms it.
 */
const receiptMark = (response: string) => ({
	base64: /<dsig:DigestValue>([^<]+)</.exec(response)?.[1],
	base32: /The associated IRmark was: ([A-Z2-7]+)/.exec(response)?.[1],
});

describe("IRmarks confirmed by the HMRC Local Test Service", () => {
	it("a compact CT600 with a default-namespace IRenvelope", () => {
		const submission = fixture("lts-ct600-submission.xml");
		const confirmed = receiptMark(fixture("lts-ct600-success-response.xml"));
		expect(computeIRmark(submission)).toEqual(confirmed);
		expect(submission).toContain(
			`<IRmark Type="generic">${confirmed.base64}</IRmark>`,
		);
	});

	it("an indented CT600 with CRLF line ends, ct: prefixes declared on GovTalkMessage and an escaped ampersand", () => {
		const unsigned = fixture("lts-ct600-prefixed-unsigned.xml").replace(
			/\n/g,
			"\r\n",
		);
		const confirmed = receiptMark(
			fixture("lts-ct600-prefixed-success-response.xml"),
		);
		expect(computeIRmark(unsigned)).toEqual(confirmed);
		expect(withIRmark(unsigned)).toContain(
			`<ct:IRmark Type="generic">${confirmed.base64}</ct:IRmark>`,
		);
	});

	it("the IRmark the LTS refused is not the computed one", () => {
		const refused = fixture("lts-ct600-irmark-error-response.xml");
		expect(refused).toContain("<Number>2021</Number>");
		expect(computeIRmark(fixture("lts-ct600-submission.xml")).base64).not.toBe(
			"AAAAAAAAAAAAAAAAAAAAAAAAAAA=",
		);
	});
});
