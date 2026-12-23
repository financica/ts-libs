import { describe, expect, it } from "vitest";
import {
	documentSpecification,
	serializeUblInvoice,
	specificationHeader,
	UblBuildError,
	type UblInvoice,
} from "../src/build/index.js";
import { parseUblInvoice } from "../src/index.js";

// The buyer issues the document in the seller's name. Parties keep their
// places in the model: the seller is still the supplier.
const doc = (overrides: Partial<UblInvoice> = {}): UblInvoice => ({
	documentType: "Invoice",
	...specificationHeader("peppol-bis-selfbilling-3"),
	id: "SB-2026-0001",
	issueDate: "2026-12-23",
	dueDate: "2027-01-22",
	currency: "EUR",
	buyerReference: "SB-2026-0001",
	seller: {
		endpoint: { scheme: "0208", value: "0733756597" },
		name: "Supplier SRL",
		address: { city: "Brussels", countryCode: "BE" },
		vatId: "BE0733756597",
		companyId: { value: "0733756597", scheme: "0208" },
	},
	buyer: {
		endpoint: { scheme: "0208", value: "0800279001" },
		name: "Buyer ASBL",
		address: { city: "Brussels", countryCode: "BE" },
		vatId: "BE0800279001",
		companyId: { value: "0800279001", scheme: "0208" },
	},
	lines: [
		{
			id: "1",
			description: "Commission",
			quantity: 1,
			unitCode: "C62",
			unitPrice: 100,
			lineExtensionAmount: 100,
			taxCategory: { id: "S", percent: 21 },
		},
	],
	taxTotal: {
		taxAmount: 21,
		subtotals: [
			{ taxableAmount: 100, taxAmount: 21, category: { id: "S", percent: 21 } },
		],
	},
	monetaryTotal: {
		lineExtensionAmount: 100,
		taxExclusiveAmount: 100,
		taxInclusiveAmount: 121,
		payableAmount: 121,
	},
	...overrides,
});

describe("serializing a self-billed document", () => {
	it("reads its specification off the customization", () => {
		expect(documentSpecification(doc())).toBe("peppol-bis-selfbilling-3");
	});

	it("writes the self-billing header and type code 389", () => {
		const parsed = parseUblInvoice(serializeUblInvoice(doc()));
		expect(parsed).toMatchObject({
			documentType: "Invoice",
			customizationId:
				"urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:selfbilling:3.0",
			profileId: "urn:fdc:peppol.eu:2017:poacc:selfbilling:01:1.0",
			invoiceTypeCode: "389",
			seller: { name: "Supplier SRL" },
			buyer: { name: "Buyer ASBL" },
		});
	});

	it("writes a self-billed credit note as 261", () => {
		const parsed = parseUblInvoice(
			serializeUblInvoice(
				doc({
					documentType: "CreditNote",
					dueDate: undefined,
					billingReference: { invoiceId: "SB-2026-0001" },
				}),
			),
		);
		expect(parsed).toMatchObject({
			documentType: "CreditNote",
			invoiceTypeCode: "261",
		});
	});

	it("keeps a self-billed debit note's 527", () => {
		const parsed = parseUblInvoice(
			serializeUblInvoice(doc({ invoiceTypeCode: "527" })),
		);
		expect(parsed?.invoiceTypeCode).toBe("527");
	});

	it.each([
		["Invoice", "380"],
		["Invoice", "261"],
		["CreditNote", "381"],
		["CreditNote", "389"],
	] as const)("refuses a %s typed %s", (documentType, invoiceTypeCode) => {
		expect(() =>
			serializeUblInvoice(
				doc({
					documentType,
					invoiceTypeCode,
					...(documentType === "CreditNote" ? { dueDate: undefined } : {}),
				}),
			),
		).toThrow(UblBuildError);
	});

	it("leaves a BIS Billing document on 380", () => {
		const parsed = parseUblInvoice(
			serializeUblInvoice(
				doc({ customizationId: undefined, profileId: undefined }),
			),
		);
		expect(parsed?.invoiceTypeCode).toBe("380");
	});
});
