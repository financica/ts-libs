import { describe, expect, it } from "vitest";
import {
	billingSpecificationOf,
	classifyPeppolDocumentType,
	PEPPOL_BILLING_SPECIFICATIONS,
	PEPPOL_BIS_CREDIT_NOTE_DOCUMENT_TYPE,
	PEPPOL_BIS_INVOICE_DOCUMENT_TYPE,
	PEPPOL_BIS_SELFBILLING_CREDIT_NOTE_DOCUMENT_TYPE,
	PEPPOL_BIS_SELFBILLING_INVOICE_DOCUMENT_TYPE,
	PINT_AUNZ_CREDIT_NOTE_DOCUMENT_TYPE,
	PINT_AUNZ_INVOICE_DOCUMENT_TYPE,
} from "../src/document-types";

describe("PEPPOL_BILLING_SPECIFICATIONS", () => {
	it("states PINT A-NZ's identifiers as the specification publishes them", () => {
		// docs.peppol.eu/poac/aunz/pint-aunz: aligned-ibrp-001-aunz and -002.
		expect(PEPPOL_BILLING_SPECIFICATIONS["pint-aunz"]).toEqual({
			customizationId: "urn:peppol:pint:billing-1@aunz-1",
			profileId: "urn:peppol:bis:billing",
			invoiceDocumentType:
				"urn:oasis:names:specification:ubl:schema:xsd:Invoice-2::Invoice##urn:peppol:pint:billing-1@aunz-1::2.1",
			creditNoteDocumentType:
				"urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2::CreditNote##urn:peppol:pint:billing-1@aunz-1::2.1",
		});
	});

	it("builds each document type from its customization", () => {
		for (const spec of Object.values(PEPPOL_BILLING_SPECIFICATIONS)) {
			expect(spec.invoiceDocumentType).toContain(
				`##${spec.customizationId}::2.1`,
			);
			expect(spec.creditNoteDocumentType).toContain(
				`##${spec.customizationId}::2.1`,
			);
		}
	});
});

describe("billingSpecificationOf", () => {
	it.each([
		[PEPPOL_BIS_INVOICE_DOCUMENT_TYPE, "peppol-bis-billing-3"],
		[PEPPOL_BIS_CREDIT_NOTE_DOCUMENT_TYPE, "peppol-bis-billing-3"],
		[
			"urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0",
			"peppol-bis-billing-3",
		],
		[PINT_AUNZ_INVOICE_DOCUMENT_TYPE, "pint-aunz"],
		[PINT_AUNZ_CREDIT_NOTE_DOCUMENT_TYPE, "pint-aunz"],
		["urn:peppol:pint:billing-1@aunz-1", "pint-aunz"],
		[PEPPOL_BIS_SELFBILLING_INVOICE_DOCUMENT_TYPE, "peppol-bis-selfbilling-3"],
		[PEPPOL_BIS_SELFBILLING_CREDIT_NOTE_DOCUMENT_TYPE, "peppol-bis-selfbilling-3"],
		[
			"urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:selfbilling:3.0",
			"peppol-bis-selfbilling-3",
		],
	] as const)("reads %s as %s", (value, expected) => {
		expect(billingSpecificationOf(value)).toBe(expected);
	});

	it("names nothing else", () => {
		// A-NZ BIS 3.0, retired in 2024, is not PINT A-NZ.
		expect(
			billingSpecificationOf(
				"urn:cen.eu:en16931:2017#conformant#urn:fdc:peppol.eu:2017:poacc:billing:international:aunz:3.0",
			),
		).toBeNull();
		expect(billingSpecificationOf("urn:peppol:pint:billing-1@sg-1")).toBeNull();
		expect(billingSpecificationOf(null)).toBeNull();
	});

	it("classifies PINT A-NZ document types like any invoice and credit note", () => {
		expect(classifyPeppolDocumentType(PINT_AUNZ_INVOICE_DOCUMENT_TYPE)).toBe(
			"invoice",
		);
		expect(classifyPeppolDocumentType(PINT_AUNZ_CREDIT_NOTE_DOCUMENT_TYPE)).toBe(
			"credit-note",
		);
	});
});
