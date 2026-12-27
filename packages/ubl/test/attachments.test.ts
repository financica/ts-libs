import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	base64DecodedSize,
	extractUblEmbeddedAttachments,
	isPdfLikeAttachment,
} from "../src/attachments.js";
import { canonicalBase64Binary } from "../src/base64-binary.js";
import { UblParseError } from "../src/errors.js";

const readFixture = (name: string) =>
	readFileSync(join(import.meta.dirname, "fixtures", name), "utf8");

describe("extractUblEmbeddedAttachments", () => {
	it("extracts an embedded PDF with content and decoded size", () => {
		const attachments = extractUblEmbeddedAttachments(
			readFixture("ubl-invoice-with-attachment.xml"),
		);

		expect(attachments).toHaveLength(1);
		const attachment = attachments[0]!;
		expect(attachment.filename).toBe("invoice.pdf");
		expect(attachment.mimeCode).toBe("application/pdf");
		expect(attachment.lineOrder).toBe(0);
		expect(attachment.base64Content.length).toBeGreaterThan(0);
		expect(attachment.sizeBytes).toBe(
			Buffer.from(attachment.base64Content, "base64").length,
		);
	});

	it("skips external-URI-only attachments", () => {
		const attachments = extractUblEmbeddedAttachments(
			readFixture("ubl-invoice-proximus.xml"),
		);
		expect(attachments).toEqual([]);
	});

	it("returns an empty list for documents without attachments", () => {
		expect(extractUblEmbeddedAttachments(readFixture("ubl-invoice.xml"))).toEqual(
			[],
		);
	});

	const withContent = (content: string) =>
		readFixture("ubl-invoice-with-attachment.xml").replace(
			">SGVsbG8=</cbc:EmbeddedDocumentBinaryObject>",
			`>${content}</cbc:EmbeddedDocumentBinaryObject>`,
		);

	it("returns line-wrapped content in canonical form", () => {
		const encoded = Buffer.from("%PDF-1.7 wrapped".repeat(20)).toString("base64");
		const wrapped = (encoded.match(/.{1,76}/g) ?? []).join("\r\n");
		const [attachment] = extractUblEmbeddedAttachments(
			withContent(`\n\t${wrapped}\n      `),
		);
		expect(attachment?.base64Content).toBe(encoded);
		expect(attachment?.sizeBytes).toBe(Buffer.from(encoded, "base64").length);
	});

	it("throws UblParseError for content outside the base64Binary grammar", () => {
		expect(() => extractUblEmbeddedAttachments(withContent("SGVsbG8"))).toThrow(
			UblParseError,
		);
	});

	it("throws UblParseError for malformed XML", () => {
		expect(() => extractUblEmbeddedAttachments("not xml")).toThrow(UblParseError);
	});

	it("throws UblParseError for XML that is not a UBL invoice", () => {
		expect(() => extractUblEmbeddedAttachments("<html/>")).toThrow(UblParseError);
	});
});

describe("canonicalBase64Binary", () => {
	it.each([
		["", ""],
		[" \n ", ""],
		["SGVsbG8=", "SGVsbG8="],
		["SGVs\r\n\tbG8 =", "SGVsbG8="],
		["SGk=", "SGk="],
		["SA==", "SA=="],
		["SGVsbG8h", "SGVsbG8h"],
	])("%j is %j", (lexical, canonical) => {
		expect(canonicalBase64Binary(lexical)).toBe(canonical);
	});

	it.each([
		["a character outside the alphabet", "SGVs*G8="],
		["a length that is not whole quads", "SGVsbG8"],
		["padding inside the value", "SG=sbG8="],
		["padding bits the last quad cannot carry", "SGl="],
		["three padding characters", "S==="],
	])("refuses %s", (_, lexical) => {
		expect(canonicalBase64Binary(lexical)).toBeNull();
	});

	it("takes a large value", () => {
		const encoded = Buffer.alloc(12 * 1024 * 1024).toString("base64");
		expect(canonicalBase64Binary(encoded)).toBe(encoded);
	});
});

describe("base64DecodedSize", () => {
	it.each([
		["", 0],
		["SGVsbG8=", 5],
		["SGk=", 2],
		["SGVsbG8gV29ybGQ=", 11],
		["SGVs\nbG8=", 5],
	])("%j decodes to %d bytes", (input, expected) => {
		expect(base64DecodedSize(input)).toBe(expected);
	});
});

describe("isPdfLikeAttachment", () => {
	it("matches by MIME type", () => {
		expect(isPdfLikeAttachment({ mimeCode: "application/pdf" })).toBe(true);
		expect(isPdfLikeAttachment({ mimeCode: "APPLICATION/PDF" })).toBe(true);
		expect(isPdfLikeAttachment({ mimeCode: "text/xml" })).toBe(false);
	});

	it("falls back to the filename extension", () => {
		expect(isPdfLikeAttachment({ filename: "Invoice.PDF" })).toBe(true);
		expect(isPdfLikeAttachment({ filename: "invoice.xml" })).toBe(false);
		expect(isPdfLikeAttachment({})).toBe(false);
	});
});
