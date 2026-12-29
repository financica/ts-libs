import { describe, expect, it } from "vitest";
import {
	buildParticipantId,
	normalizeParticipantValue,
	PEPPOL_PARTICIPANT_SCHEMES,
	parsePeppolParticipantId,
	peppolIdFromMetadata,
	hasVatPrefix,
	splitParticipantId,
} from "../src/identifiers";

/**
 * The SML name is `base32(sha256(lowercase("<scheme>:<value>")))`, so each pair
 * below is a registered-vs-NXDOMAIN fact, not a style preference: the expected
 * values were confirmed against the live production SML by NAPTR query.
 */
describe("normalizeParticipantValue", () => {
	it.each([
		// 0208 BE:EN — the enterprise number registers as 10 bare digits, but users
		// type it in its printed `0762.747.721` form.
		["0208", "0762.747.721", "0762747721"],
		// 9925 BE:VAT — the `BE` prefix is part of the registered value and must
		// survive; only the spacing and dots are decoration.
		["9925", "BE 0762.747.721", "BE0762747721"],
		// 0007 SE:ORGNR — printed with a hyphen before the last four digits,
		// registered as 10 bare digits.
		["0007", "212000-0787", "2120000787"],
		// 0204 DE:LWID — the Leitweg-ID's hyphens ARE the identifier. Stripping
		// them is the production bug this guards: `9910733568` is NXDOMAIN.
		["0204", "991-07335-68", "991-07335-68"],
		// 0246 DE:GEBA — DE[0-9]{9}(-[0-9]{5})?(\.[0-9A-Z]{1,8})?
		["0246", "DE123456789-12345.AB", "DE123456789-12345.AB"],
		// An uncatalogued scheme must fail safe and keep its separators.
		["0299", "abc-123.456", "abc-123.456"],
	])("normalizes %s:%s", (scheme, value, expected) => {
		expect(normalizeParticipantValue(scheme, value)).toBe(expected);
	});

	it("removes whitespace and illegal characters for every scheme", () => {
		// Whitespace is never legal in a value (POLICY 1), catalogued or not.
		expect(normalizeParticipantValue("0204", "  991-07335-68\t")).toBe(
			"991-07335-68",
		);
		expect(normalizeParticipantValue("0204", "991-073 35-68")).toBe("991-07335-68");
		expect(normalizeParticipantValue("0299", "a/b c:d")).toBe("abcd");
	});

	it("keeps the unreserved marks POLICY 1 allows on an uncatalogued scheme", () => {
		expect(normalizeParticipantValue("0299", "a-b.c_d~e")).toBe("a-b.c_d~e");
	});

	it("does not case-fold (buildSmlHostname lowercases before hashing)", () => {
		expect(normalizeParticipantValue("9925", "be0762747721")).toBe("be0762747721");
	});
});

describe("buildParticipantId", () => {
	it("joins the trimmed scheme to the normalized value", () => {
		expect(buildParticipantId(" 0208 ", "0762.747.721")).toBe("0208:0762747721");
		expect(buildParticipantId("0204", "991-07335-68")).toBe("0204:991-07335-68");
	});
});

const SEPARATOR = /[.\-_~]/;

describe("PEPPOL_PARTICIPANT_SCHEMES", () => {
	// Maintenance guard: the strip set is derived from `separatorFree`, so an
	// entry can only be marked strippable if its recorded structure really has no
	// separator. Adding a scheme without checking the code list fails here.
	it("marks a scheme separator-free only when its structure has no separator", () => {
		const wrong = PEPPOL_PARTICIPANT_SCHEMES.filter(
			(entry) => entry.separatorFree && SEPARATOR.test(entry.structure),
		);
		expect(wrong).toEqual([]);
	});

	it("records a separator-bearing structure for every preserved scheme", () => {
		// Non-vacuity: the predicate above actually discriminates.
		const preserved = PEPPOL_PARTICIPANT_SCHEMES.filter(
			(entry) => !entry.separatorFree,
		);
		expect(preserved.length).toBeGreaterThan(0);
		for (const entry of preserved) {
			expect(SEPARATOR.test(entry.structure)).toBe(true);
		}
	});

	it("catalogues each scheme once", () => {
		const codes = PEPPOL_PARTICIPANT_SCHEMES.map((entry) => entry.scheme);
		expect(codes).toHaveLength(new Set(codes).size);
	});

	it("covers the schemes the normalizer is asserted on", () => {
		const codes = new Set(PEPPOL_PARTICIPANT_SCHEMES.map((entry) => entry.scheme));
		for (const scheme of ["0007", "0208", "9925", "0204", "0225", "0246"]) {
			expect(codes.has(scheme)).toBe(true);
		}
	});
});

describe("parsePeppolParticipantId", () => {
	it.each([
		["0088:5488888007925", "0088:5488888007925"],
		[" 0088: 5488 8880 07925 ", "0088:5488888007925"],
		["9925:BE0793904121", "9925:BE0793904121"],
	])("reads %j", (input, expected) => {
		expect(parsePeppolParticipantId(input)).toBe(expected);
	});

	it.each(["5488888007925", "88:5488888007925", "0088:", "", null, 42])(
		"rejects %j",
		(input) => {
			expect(parsePeppolParticipantId(input)).toBeNull();
		},
	);
});

describe("peppolIdFromMetadata", () => {
	it.each([
		[{ peppol: "0088:5488888007925" }],
		[{ peppol_id: "0088:5488888007925" }],
		[{ "Peppol participant ID": "0088:5488888007925" }],
		[{ other: "x", PEPPOLID: "0088:5488888007925" }],
	])("reads the id from %j", (metadata) => {
		expect(peppolIdFromMetadata(metadata)).toBe("0088:5488888007925");
	});

	it.each([
		[{ peppol: "BE0793904121" }],
		[{ vat: "0088:5488888007925" }],
		// A GLN under another tool's own key is not a Peppol id we were given.
		[{ "GLNnr (Inexchange)": "0088:7350097150274" }],
		[null],
		[{}],
	])("finds none in %j", (metadata) => {
		expect(peppolIdFromMetadata(metadata)).toBeNull();
	});
});

describe("splitParticipantId", () => {
	it.each([
		["0208:0123456749", { scheme: "0208", value: "0123456749" }],
		["iso6523-actorid-upis::9925:BE01", { scheme: "9925", value: "BE01" }],
		[" 0088 : abc:def ", { scheme: "0088", value: "abc:def" }],
		["9925:", null],
		[":BE01", null],
		["BE01", null],
		[null, null],
	])("splits %j", (input, expected) => {
		expect(splitParticipantId(input)).toEqual(expected);
	});
});

describe("hasVatPrefix", () => {
	it.each([
		["BE0123456749", true],
		["EL123456789", true],
		["XI123456789", true],
		["U12345678", false],
		["0123456749", false],
	])("%s: %s", (vat, expected) => {
		expect(hasVatPrefix(vat)).toBe(expected);
	});
});
