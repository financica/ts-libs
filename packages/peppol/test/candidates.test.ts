import { describe, expect, it } from "vitest";
import {
	companyNumberFromVatNumber,
	listPeppolLookupCandidates,
	listPeppolParticipantCandidates,
	normalizeCompanyNumber,
	prefixVatNumber,
	vatNumberFromCompanyNumber,
} from "../src/candidates";

const ids = (candidates: { scheme: string; value: string }[]) =>
	candidates.map(({ scheme, value }) => `${scheme}:${value}`);

describe("prefixVatNumber", () => {
	it.each([
		["0123456749", "BE", "BE0123456749"],
		["123456789", "GR", "EL123456789"],
		["BE0123456749", "NL", "BE0123456749"],
		// A leading letter is not a prefix: Austrian and Spanish cores.
		["U12345678", "AT", "ATU12345678"],
		["A12345678", "ES", "ESA12345678"],
		// A GST number carries no prefix.
		["51824753556", "AU", "51824753556"],
		["0123456749", null, "0123456749"],
	])("%s in %s reads as %s", (vat, country, expected) => {
		expect(prefixVatNumber(vat, country)).toBe(expected);
	});

	it("returns null for empty input", () => {
		expect(prefixVatNumber("  ", "BE")).toBeNull();
	});
});

describe("listPeppolParticipantCandidates", () => {
	it("puts Belgium's enterprise number first and its legacy VAT scheme last", () => {
		expect(
			listPeppolParticipantCandidates({ vatNumber: "BE 0206.582.284" }),
		).toEqual([
			{ scheme: "0208", value: "0206582284", legacy: false },
			{ scheme: "9925", value: "BE0206582284", legacy: true },
		]);
	});

	it("prefixes a VAT number typed without its country", () => {
		expect(
			ids(
				listPeppolParticipantCandidates({
					vatNumber: "0206582284",
					country: "BE",
				}),
			),
		).toEqual(["0208:0206582284", "9925:BE0206582284"]);
	});

	it.each([
		["SE 502014-6865 01", null, ["0007:5020146865"]],
		["NO 932 122 995 MVA", null, ["0192:932122995"]],
		["932122995MVA", "NO", ["0192:932122995"]],
		["DK13585628", null, ["0184:13585628"]],
		["FI12345678", null, ["0216:003712345678"]],
		["NL123456789B01", null, ["9944:NL123456789B01"]],
		["ATU12345678", null, ["9914:ATU12345678"]],
		["123456789", "GR", ["9933:EL123456789"]],
	])("reaches %s through its profile", (vatNumber, country, expected) => {
		expect(ids(listPeppolParticipantCandidates({ vatNumber, country }))).toEqual(
			expected,
		);
	});

	it("addresses a French business at its reform address, then SIREN, then VAT", () => {
		expect(
			ids(listPeppolParticipantCandidates({ vatNumber: "FR40303265045" })),
		).toEqual(["0225:303265045", "0002:303265045", "9957:FR40303265045"]);
	});

	it("addresses a German business at its GEBA address, then VAT", () => {
		expect(
			ids(listPeppolParticipantCandidates({ vatNumber: "DE123456789" })),
		).toEqual(["0246:DE123456789", "9930:DE123456789"]);
	});

	it("reads a company number under the company scheme, without a VAT prefix", () => {
		expect(
			ids(
				listPeppolParticipantCandidates({
					companyNumber: "BE0793.904.121",
					country: "BE",
				}),
			),
		).toEqual(["0208:0793904121"]);
		expect(
			ids(
				listPeppolParticipantCandidates({
					companyNumber: "51824753556",
					country: "AU",
				}),
			),
		).toEqual(["0151:51824753556"]);
	});

	it("does not read a number in another country's format as a company number", () => {
		expect(
			ids(
				listPeppolParticipantCandidates({
					vatNumber: "932122995MVA",
					country: "BE",
				}),
			),
		).not.toContain("0192:932122995");
		expect(
			ids(
				listPeppolParticipantCandidates({
					vatNumber: "932122995MVA",
					country: "BE",
				}),
			),
		).not.toContain("0208:932122995M");
	});

	it("returns nothing when nothing resolves", () => {
		expect(listPeppolParticipantCandidates({})).toEqual([]);
		expect(listPeppolParticipantCandidates({ vatNumber: "0123456749" })).toEqual(
			[],
		);
	});
});

describe("listPeppolLookupCandidates", () => {
	it.each([
		["0208:0123456749", "0208:0123456749"],
		["iso6523-actorid-upis::9925:BE0123456749", "9925:BE0123456749"],
		[" 0088 : abc:def ", "0088:abc:def"],
	])("uses a participant id as-is: %s", (identifier, expected) => {
		expect(ids(listPeppolLookupCandidates(identifier, "NL"))).toEqual([expected]);
	});

	it("flags a legacy participant id", () => {
		expect(listPeppolLookupCandidates("9925:BE0123456749")[0]?.legacy).toBe(true);
	});

	it.each(["9925:", ":BE0123456749", " : "])("rejects %j", (identifier) => {
		expect(listPeppolLookupCandidates(identifier, "BE")).toEqual([]);
	});

	it.each([
		["0123456749", "BE", ["0208:0123456749", "9925:BE0123456749"]],
		["0123.456.749", "be", ["0208:0123456749", "9925:BE0123456749"]],
		["BE0123456749", null, ["0208:0123456749", "9925:BE0123456749"]],
		["123456789", "NO", ["0192:123456789"]],
		["12345678", "DK", ["0184:12345678"]],
		["5566778899", "SE", ["0007:5566778899"]],
		// A SIREN is a company number; a French VAT core is key + SIREN.
		["303265045", "FR", ["0225:303265045", "0002:303265045"]],
		[
			"40303265045",
			"FR",
			["0225:303265045", "0002:303265045", "9957:FR40303265045"],
		],
		["51824753556", "AU", ["0151:51824753556"]],
		["9429041234563", "NZ", ["0088:9429041234563"]],
		["003712345678", "FI", ["0216:003712345678"]],
		// A Y-tunnus is the OVT code behind 0037.
		["12345678", "FI", ["0216:003712345678"]],
		["U12345678", "AT", ["9914:ATU12345678"]],
		["12345678901", "IT", ["0211:IT12345678901"]],
	])("reads %s in %s", (identifier, country, expected) => {
		expect(ids(listPeppolLookupCandidates(identifier, country))).toEqual(expected);
	});

	it.each([null, undefined, "ZZ"])(
		"needs a country for a bare number (%j)",
		(country) => {
			expect(listPeppolLookupCandidates("0123456749", country)).toEqual([]);
		},
	);
});

describe("companyNumberFromVatNumber / vatNumberFromCompanyNumber", () => {
	it.each([
		["BE0206582284", "0206582284"],
		["SE556677889901", "5566778899"],
		["NO932122995MVA", "932122995"],
		["DK13585628", "13585628"],
		["FI12345678", "12345678"],
		["FR40303265045", "303265045"],
	])("reads the company number in %s", (vat, company) => {
		expect(companyNumberFromVatNumber(vat)).toBe(company);
	});

	it("needs the VAT number's exact shape", () => {
		expect(companyNumberFromVatNumber("SE5566778899")).toBeNull();
		expect(companyNumberFromVatNumber("NL123456789B01")).toBeNull();
		expect(companyNumberFromVatNumber("0206582284", "BE")).toBe("0206582284");
	});

	it.each([
		["0206.582.284", "BE", "BE0206582284"],
		["932122995", "NO", "NO932122995MVA"],
		["5566778899", "SE", "SE556677889901"],
		["13585628", "DK", "DK13585628"],
		["12345678", "FI", "FI12345678"],
	])("makes the VAT number of %s in %s", (company, country, vat) => {
		expect(vatNumberFromCompanyNumber(company, country)).toBe(vat);
	});

	it("makes none where the VAT number is not the company number plus a fixed part", () => {
		// A French VAT key is computed from the SIREN.
		expect(vatNumberFromCompanyNumber("303265045", "FR")).toBeNull();
		expect(vatNumberFromCompanyNumber("12345678", "NL")).toBeNull();
		expect(vatNumberFromCompanyNumber("02065822", "BE")).toBeNull();
	});
});

describe("normalizeCompanyNumber", () => {
	it("drops separators only where the company scheme has none", () => {
		expect(normalizeCompanyNumber("BE 0793.904.121", "BE")).toBe("0793904121");
		// Germany has no company scheme: a Handelsregister number keeps its form.
		expect(normalizeCompanyNumber(" HRB 12345 B ", "DE")).toBe("HRB 12345 B");
	});
});
