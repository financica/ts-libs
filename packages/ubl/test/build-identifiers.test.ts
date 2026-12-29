import { describe, expect, it } from "vitest";
import {
	buildCompanyId,
	extractCustomerTaxIdentifiers,
	listPeppolReceiverIdentifierCandidates,
	normalizeCompanyNumberForCountry,
	parsePeppolEndpoint,
	resolveCompanyIdScheme,
	resolveVatEndpoint,
} from "../src/build/index.js";

describe("normalizeCompanyNumberForCountry", () => {
	it("strips dots, spaces, and BE prefix for Belgian numbers", () => {
		expect(normalizeCompanyNumberForCountry("BE", "BE 0793.904.121")).toBe(
			"0793904121",
		);
	});

	it("trims but does not reformat numbers in unknown countries", () => {
		expect(normalizeCompanyNumberForCountry("US", "  12-3456789  ")).toBe(
			"12-3456789",
		);
	});

	it("returns empty string for empty input", () => {
		expect(normalizeCompanyNumberForCountry("BE", null)).toBe("");
	});
});

describe("resolveCompanyIdScheme", () => {
	it("maps BE/NL/FR country codes to ICD schemes", () => {
		expect(
			resolveCompanyIdScheme({ countryCode: "BE", companyNumber: "0793904121" }),
		).toBe("0208");
		expect(
			resolveCompanyIdScheme({ countryCode: "NL", companyNumber: "12345678" }),
		).toBe("0106");
		expect(
			resolveCompanyIdScheme({ countryCode: "FR", companyNumber: "123456789" }),
		).toBe("0002");
	});

	it("infers from the number prefix when country is unknown", () => {
		expect(
			resolveCompanyIdScheme({
				countryCode: null,
				companyNumber: "BE0793904121",
			}),
		).toBe("0208");
	});

	it("returns undefined for unsupported countries and empty input", () => {
		expect(
			resolveCompanyIdScheme({ countryCode: "DE", companyNumber: "12345" }),
		).toBeUndefined();
		expect(
			resolveCompanyIdScheme({ countryCode: "BE", companyNumber: null }),
		).toBeUndefined();
	});
});

describe("buildCompanyId", () => {
	it("normalizes the value and attaches the scheme", () => {
		expect(
			buildCompanyId({ countryCode: "BE", companyNumber: "BE 0793.904.121" }),
		).toEqual({ value: "0793904121", scheme: "0208" });
	});

	it("returns undefined when there is no company number", () => {
		expect(
			buildCompanyId({ countryCode: "BE", companyNumber: null }),
		).toBeUndefined();
	});
});

describe("parsePeppolEndpoint", () => {
	it("splits scheme:value", () => {
		expect(parsePeppolEndpoint("0208:0800279001")).toEqual({
			scheme: "0208",
			value: "0800279001",
		});
	});

	it("returns undefined without an explicit scheme", () => {
		expect(parsePeppolEndpoint("0800279001")).toBeUndefined();
		expect(parsePeppolEndpoint(null)).toBeUndefined();
		expect(parsePeppolEndpoint(":value")).toBeUndefined();
	});
});

describe("extractCustomerTaxIdentifiers", () => {
	it("extracts VAT and Peppol identifiers from a Stripe-style array", () => {
		const ids = extractCustomerTaxIdentifiers([
			{ type: "eu_vat", value: "BE0793904121" },
			{ type: "peppol_id", value: "0208:0793904121" },
		]);
		expect(ids.vatNumber).toBe("BE0793904121");
		expect(ids.peppolID).toBe("0208:0793904121");
	});

	it("keeps a non-VAT registration number as the tax number", () => {
		const ids = extractCustomerTaxIdentifiers([
			{ type: "ca_gst_hst", value: "798718490RT0001" },
			{ type: "ca_qst", value: "1223161819TQ0001" },
		]);
		expect(ids).toEqual({
			peppolID: null,
			glnNumber: null,
			taxNumber: "798718490RT0001",
			vatNumber: null,
		});
		expect(
			extractCustomerTaxIdentifiers([{ type: "au_abn", value: "51824753556" }])
				.taxNumber,
		).toBe("51824753556");
	});

	it("returns nulls for empty/non-array input", () => {
		expect(extractCustomerTaxIdentifiers(null)).toEqual({
			peppolID: null,
			glnNumber: null,
			taxNumber: null,
			vatNumber: null,
		});
	});
});

describe("resolveVatEndpoint", () => {
	it("derives the EAS scheme from the VAT number's country prefix", () => {
		expect(resolveVatEndpoint({ vatNumber: "BE0206582284" })).toEqual({
			scheme: "9925",
			value: "BE0206582284",
		});
		expect(resolveVatEndpoint({ vatNumber: "NL123456789B01" })).toEqual({
			scheme: "9944",
			value: "NL123456789B01",
		});
		expect(resolveVatEndpoint({ vatNumber: "DE 123 456 789" })).toEqual({
			scheme: "9930",
			value: "DE123456789",
		});
	});

	it("maps the Greek EL VAT prefix to the GR scheme", () => {
		expect(resolveVatEndpoint({ vatNumber: "EL123456789" })).toEqual({
			scheme: "9933",
			value: "EL123456789",
		});
	});

	it("returns undefined for countries that route on the registry number (Norway)", () => {
		expect(resolveVatEndpoint({ vatNumber: "NO999999999MVA" })).toBeUndefined();
	});

	it("uses @financica/peppol's country resolution (no Swedish VAT scheme, Italy 0211)", () => {
		// SE:VAT 9955 is withdrawn from the EAS list: a Swedish VAT number is no
		// participant identifier.
		expect(resolveVatEndpoint({ vatNumber: "SE556677889901" })).toBeUndefined();
		expect(resolveVatEndpoint({ vatNumber: "IT12345678901" })?.scheme).toBe("0211");
	});

	it("covers non-EU VAT schemes from the full EAS list (Switzerland, Serbia)", () => {
		expect(resolveVatEndpoint({ vatNumber: "CHE123456789" })?.scheme).toBe("9927");
		expect(resolveVatEndpoint({ vatNumber: "RS123456789" })?.scheme).toBe("9948");
	});

	it("prefixes a VAT number stored without its country", () => {
		expect(
			resolveVatEndpoint({ vatNumber: "0206.582.284", countryCode: "BE" }),
		).toEqual({ scheme: "9925", value: "BE0206582284" });
		expect(
			resolveVatEndpoint({ vatNumber: "123456789", countryCode: "GR" }),
		).toEqual({
			scheme: "9933",
			value: "EL123456789",
		});
	});

	it("returns undefined for empty input", () => {
		expect(resolveVatEndpoint({ vatNumber: null })).toBeUndefined();
	});

	it("drops the printed punctuation a VAT scheme's value never carries", () => {
		// 9925 (BE:VAT) is `BE` + 10 digits; the dots are how the number is
		// printed, and a participant lookup hashes the value exactly.
		expect(resolveVatEndpoint({ vatNumber: " BE 0762.747.721 " })).toEqual({
			scheme: "9925",
			value: "BE0762747721",
		});
	});
});

describe("listPeppolReceiverIdentifierCandidates", () => {
	it("qualifies a Belgian VAT number, the 0208 enterprise number first", () => {
		expect(
			listPeppolReceiverIdentifierCandidates({ vatNumber: "BE0206582284" }),
		).toEqual(["0208:0206582284", "9925:BE0206582284"]);
	});

	it("passes an explicit Peppol ID through, then de-duplicates the fallback", () => {
		expect(
			listPeppolReceiverIdentifierCandidates({
				peppolID: "0208:0206582284",
				vatNumber: "BE0206582284",
			}),
		).toEqual(["0208:0206582284", "9925:BE0206582284"]);
	});

	it("reaches a Swedish VAT number through its organisationsnummer under 0007", () => {
		expect(
			listPeppolReceiverIdentifierCandidates({ vatNumber: "SE 502014-6865 01" }),
		).toEqual(["0007:5020146865"]);
	});

	it("reaches a Norwegian VAT number through its organisasjonsnummer under 0192", () => {
		// Stripe's `no_vat` value carries no `NO` prefix; a real NO customer's
		// tax id produced no candidate at all, so the send was refused.
		expect(
			listPeppolReceiverIdentifierCandidates({ vatNumber: "932122995MVA" }, "NO"),
		).toEqual(["0192:932122995"]);
		expect(
			listPeppolReceiverIdentifierCandidates({ vatNumber: "NO 932 122 995 MVA" }),
		).toEqual(["0192:932122995"]);
	});

	it("does not read a bare ...MVA number as Norwegian outside Norway", () => {
		expect(
			listPeppolReceiverIdentifierCandidates({ vatNumber: "932122995MVA" }, "BE"),
		).not.toContain("0192:932122995");
	});

	it("reaches a Danish VAT number through its CVR number under 0184", () => {
		expect(
			listPeppolReceiverIdentifierCandidates({ vatNumber: "DK13585628" }),
		).toEqual(["0184:13585628"]);
	});

	it("maps a GLN to EAS 0088", () => {
		expect(
			listPeppolReceiverIdentifierCandidates({ glnNumber: "5400112000011" }),
		).toEqual(["0088:5400112000011"]);
	});

	it("qualifies a Belgian VAT number stored without its prefix", () => {
		expect(
			listPeppolReceiverIdentifierCandidates({ vatNumber: "0206582284" }, "BE"),
		).toEqual(["0208:0206582284", "9925:BE0206582284"]);
	});

	it("tries the country's preferred address first (France, Germany)", () => {
		expect(
			listPeppolReceiverIdentifierCandidates({ vatNumber: "FR40303265045" }),
		).toEqual(["0225:303265045", "0002:303265045", "9957:FR40303265045"]);
		expect(
			listPeppolReceiverIdentifierCandidates({ vatNumber: "DE123456789" }),
		).toEqual(["0246:DE123456789", "9930:DE123456789"]);
	});

	it("reads a tax number under the country's company scheme", () => {
		expect(
			listPeppolReceiverIdentifierCandidates({ taxNumber: "51824753556" }, "AU"),
		).toEqual(["0151:51824753556"]);
	});

	it("returns an empty list when no identifier resolves to a scheme", () => {
		expect(listPeppolReceiverIdentifierCandidates({})).toEqual([]);
	});
});
