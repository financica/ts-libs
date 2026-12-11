import { describe, expect, it } from "vitest";
import {
	buildSupplierParty,
	coerceLinesForSupplierVatStatus,
	documentSpecification,
	extractCustomerTaxIdentifiers,
	serializeUblInvoice,
	specificationHeader,
	taxCategoryFromReasonOrRate,
	UblBuildError,
	type UblInvoice,
	type UblParty,
} from "../src/build/index.js";

const ABN = "51824753556";
const BUYER_ABN = "53004085616";

const party = (overrides: Partial<UblParty> = {}): UblParty => ({
	endpoint: { scheme: "0151", value: ABN },
	name: "Acme Pty Ltd",
	address: {
		street: "1 George Street",
		city: "Sydney",
		postalZone: "2000",
		countryCode: "AU",
	},
	vatId: ABN,
	companyId: { value: ABN, scheme: "0151" },
	...overrides,
});

const doc = (overrides: Partial<UblInvoice> = {}): UblInvoice => ({
	documentType: "Invoice",
	...specificationHeader("pint-aunz"),
	id: "AU-0001",
	issueDate: "2026-12-10",
	dueDate: "2027-01-09",
	currency: "AUD",
	buyerReference: "AU-0001",
	seller: party(),
	buyer: party({
		name: "Trotters Pty Ltd",
		endpoint: { scheme: "0151", value: BUYER_ABN },
		vatId: undefined,
		companyId: { value: BUYER_ABN, scheme: "0151" },
	}),
	lines: [
		{
			id: "1",
			description: "Consulting",
			quantity: 1,
			unitCode: "C62",
			unitPrice: 100,
			lineExtensionAmount: 100,
			taxCategory: { id: "S", percent: 10 },
		},
	],
	taxTotal: {
		taxAmount: 10,
		subtotals: [
			{ taxableAmount: 100, taxAmount: 10, category: { id: "S", percent: 10 } },
		],
	},
	monetaryTotal: {
		lineExtensionAmount: 100,
		taxExclusiveAmount: 100,
		taxInclusiveAmount: 110,
		payableAmount: 110,
	},
	...overrides,
});

describe("documentSpecification", () => {
	it("reads the specification off the customization, BIS by default", () => {
		expect(documentSpecification(doc())).toBe("pint-aunz");
		expect(documentSpecification({ customizationId: undefined })).toBe(
			"peppol-bis-billing-3",
		);
		expect(
			documentSpecification({
				customizationId:
					"urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0",
			}),
		).toBe("peppol-bis-billing-3");
	});
});

describe("serializing a PINT A-NZ document", () => {
	it("writes its header and states GST wherever the model names no scheme", () => {
		const xml = serializeUblInvoice(doc());
		expect(xml).toContain(
			"<cbc:CustomizationID>urn:peppol:pint:billing-1@aunz-1</cbc:CustomizationID>",
		);
		expect(xml).toContain("<cbc:ProfileID>urn:peppol:bis:billing</cbc:ProfileID>");
		// Seller tax registration, line, breakdown: three GST schemes, no VAT.
		expect(xml.match(/<cbc:ID>GST<\/cbc:ID>/g)).toHaveLength(3);
		expect(xml).not.toContain("<cbc:ID>VAT</cbc:ID>");
	});

	it("leaves a BIS document's VAT as it was", () => {
		const bis = doc({ customizationId: undefined, profileId: undefined });
		const xml = serializeUblInvoice({
			...bis,
			seller: party({
				endpoint: { scheme: "0208", value: "0800279001" },
				address: { city: "Brussels", countryCode: "BE" },
				vatId: "BE0800279001",
				companyId: { value: "0800279001", scheme: "0208" },
			}),
			buyer: party({
				endpoint: { scheme: "0208", value: "0733756597" },
				address: { city: "Brussels", countryCode: "BE" },
				vatId: undefined,
				companyId: undefined,
			}),
		});
		expect(xml).toContain("<cbc:ID>VAT</cbc:ID>");
		expect(xml).not.toContain("GST");
	});

	it("refuses a tax category A-NZ does not have", () => {
		const reverseCharged = doc({
			lines: [
				{ ...doc().lines[0], id: "1", taxCategory: { id: "AE", percent: 0 } },
			],
			taxTotal: {
				taxAmount: 0,
				subtotals: [
					{
						taxableAmount: 100,
						taxAmount: 0,
						category: { id: "AE", percent: 0 },
					},
				],
			},
			monetaryTotal: {
				lineExtensionAmount: 100,
				taxExclusiveAmount: 100,
				taxInclusiveAmount: 100,
				payableAmount: 100,
			},
		});
		expect(() => serializeUblInvoice(reverseCharged)).toThrow(
			/aligned-ibrp-cl-01-aunz/,
		);
	});

	it("refuses a rate on a supply not subject to tax", () => {
		const withRate = doc({
			lines: [
				{ ...doc().lines[0], id: "1", taxCategory: { id: "O", percent: 0 } },
			],
			taxTotal: {
				taxAmount: 0,
				subtotals: [
					{
						taxableAmount: 100,
						taxAmount: 0,
						category: { id: "O", percent: 0 },
					},
				],
			},
			monetaryTotal: {
				lineExtensionAmount: 100,
				taxExclusiveAmount: 100,
				taxInclusiveAmount: 100,
				payableAmount: 100,
			},
		});
		expect(() => serializeUblInvoice(withRate)).toThrow(/aligned-ibrp-o-05-aunz/);
	});

	it("refuses an Australian seller without its ABN", () => {
		expect(() =>
			serializeUblInvoice(doc({ seller: party({ companyId: undefined }) })),
		).toThrow(/aligned-ibr-001-aunz/);
		expect(() =>
			serializeUblInvoice(
				doc({ seller: party({ companyId: { value: ABN, scheme: "0088" } }) }),
			),
		).toThrow(/aligned-ibr-001-aunz/);
	});

	it("refuses a New Zealand buyer without its NZBN", () => {
		const buyer = party({
			name: "Harbour Supplies Ltd",
			address: { city: "Wellington", countryCode: "NZ" },
			endpoint: { scheme: "0088", value: "9429033591476" },
			companyId: undefined,
		});
		expect(() => serializeUblInvoice(doc({ buyer }))).toThrow(
			/aligned-ibr-005-aunz/,
		);
	});

	it("asks nothing of a buyer outside Australia and New Zealand", () => {
		const buyer = party({
			name: "Acme BE",
			address: { city: "Brussels", countryCode: "BE" },
			endpoint: { scheme: "0208", value: "0733756597" },
			vatId: "BE0733756597",
			companyId: undefined,
		});
		expect(() => serializeUblInvoice(doc({ buyer }))).not.toThrow();
	});
});

const category = (taxabilityReason: string | null, rate = 0) =>
	taxCategoryFromReasonOrRate({
		taxabilityReason,
		rate,
		specification: "pint-aunz",
	});

describe("taxCategoryFromReasonOrRate under PINT A-NZ", () => {
	it("maps Stripe's reasons onto A-NZ's five categories", () => {
		expect(category(null, 10)).toEqual({ id: "S", percent: 10 });
		expect(category("zero_rated")).toEqual({ id: "Z", percent: 0 });
		expect(category("product_exempt")).toEqual({
			id: "E",
			percent: 0,
			exemptionReason: "Exempt from GST based on the supplied goods or services",
		});
		expect(category("not_collecting")).toEqual({
			id: "O",
			exemptionReason: "GST not collected",
		});
		expect(category("export")).toEqual({
			id: "G",
			percent: 0,
			exemptionReason: "Export",
		});
	});

	it("refuses a reverse charge and an intra-community supply", () => {
		expect(() => category("reverse_charge")).toThrow(UblBuildError);
		expect(() => category("intra_community")).toThrow(UblBuildError);
	});

	it("is unchanged for BIS Billing 3.0", () => {
		expect(
			taxCategoryFromReasonOrRate({
				taxabilityReason: "not_collecting",
				rate: 0,
			}),
		).toEqual({ id: "E", percent: 0, exemptionReason: "VAT not collected" });
	});
});

describe("a seller not registered for GST", () => {
	it("states every line as not subject to tax", () => {
		const lines = coerceLinesForSupplierVatStatus(
			doc().lines,
			"not_subject",
			"AU",
			"pint-aunz",
		);
		expect(lines[0]?.taxCategory).toEqual({
			id: "O",
			exemptionReason: "Seller not registered for GST",
		});
	});
});

describe("GST identifiers", () => {
	it("are stated without a country prefix", () => {
		const seller = buildSupplierParty({
			name: "Kiwi Widgets Ltd",
			countryCode: "NZ",
			address: { city: "Auckland", country: "NZ" },
			companyNumber: "9429041234563",
			vatNumber: "123456789",
			vatStatus: "subject",
		});
		expect(seller.vatId).toBe("123456789");
		expect(seller.companyId).toEqual({ value: "9429041234563", scheme: "0088" });
	});

	it("read Stripe's nz_gst as the tax registration, its au_abn as the company", () => {
		expect(
			extractCustomerTaxIdentifiers([
				{ type: "au_arn", value: "123456789012" },
				{ type: "au_abn", value: BUYER_ABN },
			]),
		).toEqual({
			peppolID: null,
			glnNumber: null,
			taxNumber: BUYER_ABN,
			vatNumber: null,
		});
		expect(
			extractCustomerTaxIdentifiers([{ type: "nz_gst", value: "987654321" }]),
		).toEqual({
			peppolID: null,
			glnNumber: null,
			taxNumber: null,
			vatNumber: "987654321",
		});
	});
});
