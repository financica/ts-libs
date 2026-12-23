/**
 * Peppol billing document type identifiers (BIS Billing 3.0 and PINT A-NZ)
 * and a classifier for the raw busdox document type ids advertised by an SMP.
 *
 * Free of Node built-ins, so it is safe to import in a browser bundle (e.g. to
 * label the document types returned by {@link lookupPeppolParticipant}).
 */

/** Canonical Peppol BIS Billing 3.0 invoice document type identifier. */
export const PEPPOL_BIS_INVOICE_DOCUMENT_TYPE =
	"urn:oasis:names:specification:ubl:schema:xsd:Invoice-2::Invoice##urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0::2.1";

/** Canonical Peppol BIS Billing 3.0 credit note document type identifier. */
export const PEPPOL_BIS_CREDIT_NOTE_DOCUMENT_TYPE =
	"urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2::CreditNote##urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0::2.1";

/** Peppol BIS Billing 3.0 process (profile) identifier. */
export const PEPPOL_BIS_BILLING_PROCESS = "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0";

/**
 * PINT A-NZ, the Peppol International billing specification for Australia and
 * New Zealand (`cbc:CustomizationID`, BT-24). It replaced A-NZ Peppol BIS
 * Billing 3.0 on 15 November 2024.
 */
export const PINT_AUNZ_CUSTOMIZATION_ID = "urn:peppol:pint:billing-1@aunz-1";

/** The Peppol International billing process (`cbc:ProfileID`, BT-23). */
export const PEPPOL_PINT_BILLING_PROCESS = "urn:peppol:bis:billing";

/** PINT A-NZ invoice document type identifier. */
export const PINT_AUNZ_INVOICE_DOCUMENT_TYPE = `urn:oasis:names:specification:ubl:schema:xsd:Invoice-2::Invoice##${PINT_AUNZ_CUSTOMIZATION_ID}::2.1`;

/** PINT A-NZ credit note document type identifier. */
export const PINT_AUNZ_CREDIT_NOTE_DOCUMENT_TYPE = `urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2::CreditNote##${PINT_AUNZ_CUSTOMIZATION_ID}::2.1`;

/** The EN 16931 + Peppol BIS Billing 3.0 customization (`cbc:CustomizationID`, BT-24). */
export const PEPPOL_BIS_BILLING_CUSTOMIZATION_ID =
	"urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0";

/**
 * The EN 16931 + Peppol BIS Self-Billing 3.0 customization
 * (`cbc:CustomizationID`, BT-24).
 */
export const PEPPOL_BIS_SELFBILLING_CUSTOMIZATION_ID =
	"urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:selfbilling:3.0";

/** Peppol BIS Self-Billing 3.0 process (profile) identifier. */
export const PEPPOL_BIS_SELFBILLING_PROCESS =
	"urn:fdc:peppol.eu:2017:poacc:selfbilling:01:1.0";

/** Peppol BIS Self-Billing 3.0 invoice document type identifier. */
export const PEPPOL_BIS_SELFBILLING_INVOICE_DOCUMENT_TYPE = `urn:oasis:names:specification:ubl:schema:xsd:Invoice-2::Invoice##${PEPPOL_BIS_SELFBILLING_CUSTOMIZATION_ID}::2.1`;

/** Peppol BIS Self-Billing 3.0 credit note document type identifier. */
export const PEPPOL_BIS_SELFBILLING_CREDIT_NOTE_DOCUMENT_TYPE = `urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2::CreditNote##${PEPPOL_BIS_SELFBILLING_CUSTOMIZATION_ID}::2.1`;

/**
 * A Peppol billing specification an invoice or credit note is written to:
 * Peppol BIS Billing 3.0 in Europe, PINT A-NZ in Australia and New Zealand,
 * and Peppol BIS Self-Billing 3.0 for a document the buyer issues in the
 * seller's name. A self-billed document travels the other way: the buyer's
 * access point sends it and the seller's endpoint receives it.
 */
export type PeppolBillingSpecification =
	| "peppol-bis-billing-3"
	| "pint-aunz"
	| "peppol-bis-selfbilling-3";

export interface PeppolBillingSpecificationIdentifiers {
	/** `cbc:CustomizationID` (BT-24). */
	customizationId: string;
	/** `cbc:ProfileID` (BT-23), also the Peppol process identifier. */
	profileId: string;
	/** The document type identifier an SMP advertises for an invoice. */
	invoiceDocumentType: string;
	/** The document type identifier an SMP advertises for a credit note. */
	creditNoteDocumentType: string;
}

/** The identifiers of each {@link PeppolBillingSpecification}. */
export const PEPPOL_BILLING_SPECIFICATIONS: Record<
	PeppolBillingSpecification,
	PeppolBillingSpecificationIdentifiers
> = {
	"peppol-bis-billing-3": {
		customizationId: PEPPOL_BIS_BILLING_CUSTOMIZATION_ID,
		profileId: PEPPOL_BIS_BILLING_PROCESS,
		invoiceDocumentType: PEPPOL_BIS_INVOICE_DOCUMENT_TYPE,
		creditNoteDocumentType: PEPPOL_BIS_CREDIT_NOTE_DOCUMENT_TYPE,
	},
	"pint-aunz": {
		customizationId: PINT_AUNZ_CUSTOMIZATION_ID,
		profileId: PEPPOL_PINT_BILLING_PROCESS,
		invoiceDocumentType: PINT_AUNZ_INVOICE_DOCUMENT_TYPE,
		creditNoteDocumentType: PINT_AUNZ_CREDIT_NOTE_DOCUMENT_TYPE,
	},
	"peppol-bis-selfbilling-3": {
		customizationId: PEPPOL_BIS_SELFBILLING_CUSTOMIZATION_ID,
		profileId: PEPPOL_BIS_SELFBILLING_PROCESS,
		invoiceDocumentType: PEPPOL_BIS_SELFBILLING_INVOICE_DOCUMENT_TYPE,
		creditNoteDocumentType: PEPPOL_BIS_SELFBILLING_CREDIT_NOTE_DOCUMENT_TYPE,
	},
};

/**
 * The billing specification a `cbc:CustomizationID` (BT-24) or a document type
 * identifier is written to, or null for anything else (an order, a national
 * CIUS this package does not name).
 *
 * A BIS Billing 3.0 customization may carry an extension after it (a national
 * CIUS such as XRechnung's `#conformant#…`), which is still BIS 3 on the wire;
 * a PINT A-NZ one is matched on its own prefix, so a receiver that advertises
 * the wildcard form is read the same way.
 */
export const billingSpecificationOf = (
	customizationOrDocumentType: string | null | undefined,
): PeppolBillingSpecification | null => {
	const value = (customizationOrDocumentType ?? "").trim();
	if (value.includes(PINT_AUNZ_CUSTOMIZATION_ID)) return "pint-aunz";
	if (value.includes("urn:fdc:peppol.eu:2017:poacc:billing:3.0")) {
		return "peppol-bis-billing-3";
	}
	if (value.includes("urn:fdc:peppol.eu:2017:poacc:selfbilling:3.0")) {
		return "peppol-bis-selfbilling-3";
	}
	return null;
};

/** Peppol Invoice Response (business-level accept/reject) document type identifier. */
export const PEPPOL_BIS_INVOICE_RESPONSE_DOCUMENT_TYPE =
	"urn:oasis:names:specification:ubl:schema:xsd:ApplicationResponse-2::ApplicationResponse##urn:fdc:peppol.eu:poacc:trns:invoice_response:3::2.1";

/** Peppol Invoice Response process (profile) identifier. */
export const PEPPOL_BIS_INVOICE_RESPONSE_PROCESS =
	"urn:fdc:peppol.eu:poacc:bis:invoice_response:3";

/**
 * Coarse families of Peppol BIS document types, enough to tell a user what a
 * participant can receive. `other` is the catch-all for anything we don't label.
 */
export type PeppolDocumentTypeKind =
	| "invoice"
	| "credit-note"
	| "self-billing-invoice"
	| "self-billing-credit-note"
	| "invoice-response"
	| "message-level-response"
	| "order"
	| "order-response"
	| "despatch-advice"
	| "catalogue"
	| "reminder"
	| "other";

/**
 * Classify a raw busdox document type identifier (the decoded value behind an
 * SMP `ServiceMetadataReference` href) into a {@link PeppolDocumentTypeKind}.
 *
 * The identifier encodes the root UBL element and a customization id, e.g.
 * `…:Invoice-2::Invoice##urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0::2.1`.
 * We match on the root element first, then refine with the customization (self
 * billing, invoice response vs. message level response).
 */
export const classifyPeppolDocumentType = (rawId: string): PeppolDocumentTypeKind => {
	const haystack = rawId.toLowerCase();
	const isSelfBilling =
		haystack.includes("selfbilling") || haystack.includes("self-billing");

	if (haystack.includes("::invoice##") || haystack.includes(":invoice-2::invoice")) {
		return isSelfBilling ? "self-billing-invoice" : "invoice";
	}
	if (haystack.includes(":creditnote-2::creditnote")) {
		return isSelfBilling ? "self-billing-credit-note" : "credit-note";
	}
	if (haystack.includes(":applicationresponse-2::applicationresponse")) {
		if (
			haystack.includes("invoice_response") ||
			haystack.includes("invoiceresponse")
		) {
			return "invoice-response";
		}
		return "message-level-response";
	}
	if (haystack.includes(":orderresponse")) return "order-response";
	if (haystack.includes(":order-2::order")) return "order";
	if (haystack.includes(":despatchadvice-2::despatchadvice"))
		return "despatch-advice";
	if (haystack.includes(":catalogue-2::catalogue")) return "catalogue";
	if (haystack.includes(":reminder-2::reminder")) return "reminder";
	return "other";
};
