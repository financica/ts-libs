import {
	billingSpecificationOf,
	PEPPOL_BILLING_SPECIFICATIONS,
	type PeppolBillingSpecification,
} from "@financica/peppol/document-types";
import { UblBuildError } from "../errors";
import type { UblInvoice, UblParty, UblTaxCategory } from "../types";
import {
	GST_TAX_SCHEME_ID,
	SELF_BILLED_CREDIT_NOTE_TYPE_CODE,
	SELF_BILLED_DEBIT_NOTE_TYPE_CODE,
	SELF_BILLED_INVOICE_TYPE_CODE,
} from "./ubl/constants";

// A document is written to one billing specification, named by its
// `cbc:CustomizationID` (BT-24): Peppol BIS Billing 3.0 in Europe, PINT A-NZ
// in Australia and New Zealand, Peppol BIS Self-Billing 3.0 for a document the
// buyer issues in the seller's name. The model is the same for all. What
// differs is the tax scheme the document states (VAT or GST), the tax
// categories it may use, the identifiers it must carry and its type code, and
// those are applied here, from the customization, so a builder only has to
// set the header.

export type { PeppolBillingSpecification } from "@financica/peppol/document-types";

/**
 * The header of a document written to `specification`: its
 * `cbc:CustomizationID` (BT-24) and `cbc:ProfileID` (BT-23).
 */
export const specificationHeader = (
	specification: PeppolBillingSpecification,
): Pick<UblInvoice, "customizationId" | "profileId"> => {
	const { customizationId, profileId } = PEPPOL_BILLING_SPECIFICATIONS[specification];
	return { customizationId, profileId };
};

/**
 * The specification a document is written to, read off its customization. A
 * document without one, or with a customization this package does not name
 * (a national CIUS), is BIS Billing 3.0, the serializer's default.
 */
export const documentSpecification = (
	doc: Pick<UblInvoice, "customizationId">,
): PeppolBillingSpecification =>
	billingSpecificationOf(doc.customizationId) ?? "peppol-bis-billing-3";

/** UNCL5305 codes PINT A-NZ allows (aligned-ibrp-cl-01-aunz). */
const PINT_AUNZ_TAX_CATEGORIES = new Set(["S", "Z", "E", "G", "O"]);

/**
 * The registry scheme an A-NZ party's legal entity identifier must carry, by
 * the party's country: the ABN in Australia, the NZBN in New Zealand
 * (aligned-ibr-001/002-aunz for the seller, 004/005 for the buyer).
 */
const PINT_AUNZ_REGISTRY: Record<string, { scheme: string; name: string }> = {
	AU: { scheme: "0151", name: "ABN" },
	NZ: { scheme: "0088", name: "NZBN" },
};

/** Every tax category the document states, with its model path. */
const taxCategories = (doc: UblInvoice): [UblTaxCategory | undefined, string][] => [
	...doc.lines.map((line, index): [UblTaxCategory | undefined, string] => [
		line.taxCategory,
		`lines[${index}].taxCategory`,
	]),
	...(doc.allowanceCharges ?? []).map(
		(item, index): [UblTaxCategory | undefined, string] => [
			item.taxCategory,
			`allowanceCharges[${index}].taxCategory`,
		],
	),
	...doc.taxTotal.subtotals.map(
		(subtotal, index): [UblTaxCategory | undefined, string] => [
			subtotal.category,
			`taxTotal.subtotals[${index}].category`,
		],
	),
];

const validatePintAunzParty = (
	party: UblParty,
	role: "seller" | "buyer",
	rules: { AU: string; NZ: string },
): void => {
	const country = party.address?.countryCode?.toUpperCase() ?? "";
	const registry = PINT_AUNZ_REGISTRY[country];
	if (!registry) return;
	if (!party.companyId?.value || party.companyId.scheme !== registry.scheme) {
		const rule = country === "AU" ? rules.AU : rules.NZ;
		throw new UblBuildError(
			`${rule}: a ${role} in ${country} needs its ${registry.name} as legal entity identifier (BT-${role === "seller" ? 30 : 47}, ${role}.companyId with scheme ${registry.scheme})`,
		);
	}
};

/**
 * The rules PINT A-NZ adds to the model's common ones, each a fatal assertion
 * of the A-NZ schematron: the tax categories it allows, no rate on "not
 * subject to tax", and the ABN or NZBN of an Australian or New Zealand seller
 * and buyer.
 *
 * @throws {UblBuildError} naming the rule.
 */
const validatePintAunz = (doc: UblInvoice): void => {
	for (const [category, path] of taxCategories(doc)) {
		const id = category?.id;
		if (id === undefined) continue;
		if (!PINT_AUNZ_TAX_CATEGORIES.has(id)) {
			throw new UblBuildError(
				`aligned-ibrp-cl-01-aunz: ${path}.id is ${id}, which PINT A-NZ does not have (S, Z, E, G or O)`,
			);
		}
		if (id === "O" && category?.percent !== undefined) {
			throw new UblBuildError(
				`aligned-ibrp-o-05-aunz: ${path} is not subject to tax (O) and must carry no rate`,
			);
		}
	}
	validatePintAunzParty(doc.seller, "seller", {
		AU: "aligned-ibr-001-aunz",
		NZ: "aligned-ibr-002-aunz",
	});
	validatePintAunzParty(doc.buyer, "buyer", {
		AU: "aligned-ibr-004-aunz",
		NZ: "aligned-ibr-005-aunz",
	});
};

/**
 * Check what the document's specification requires beyond the common model.
 * BIS Billing 3.0 adds nothing: its rules are the serializer's own.
 *
 * @throws {UblBuildError} naming the rule.
 */
export const validateSpecification = (doc: UblInvoice): void => {
	const specification = documentSpecification(doc);
	if (specification === "pint-aunz") validatePintAunz(doc);
	if (specification === "peppol-bis-selfbilling-3") validateSelfBilling(doc);
};

/** The type codes Self-Billing 3.0 has (UNCL1001-sbinv, UNCL1001-sbcn). */
const SELF_BILLING_TYPE_CODES: Record<UblInvoice["documentType"], readonly string[]> = {
	Invoice: [SELF_BILLED_INVOICE_TYPE_CODE, SELF_BILLED_DEBIT_NOTE_TYPE_CODE],
	CreditNote: [SELF_BILLED_CREDIT_NOTE_TYPE_CODE],
};

/** PEPPOL-EN16931-P0100 (invoice) and P0101 (credit note), both fatal. */
const validateSelfBilling = (doc: UblInvoice): void => {
	const allowed = SELF_BILLING_TYPE_CODES[doc.documentType];
	if (doc.invoiceTypeCode !== undefined && !allowed.includes(doc.invoiceTypeCode)) {
		throw new UblBuildError(
			`A self-billed ${doc.documentType === "CreditNote" ? "credit note" : "invoice"} takes type code ${allowed.join(" or ")} (invoiceTypeCode, BT-3, PEPPOL-EN16931-${doc.documentType === "CreditNote" ? "P0101" : "P0100"}), not ${doc.invoiceTypeCode}`,
		);
	}
};

const withScheme = (
	category: UblTaxCategory | undefined,
	schemeId: string,
): UblTaxCategory | undefined =>
	category && category.schemeId === undefined ? { ...category, schemeId } : category;

const partyWithScheme = (
	party: UblParty | undefined,
	schemeId: string,
): UblParty | undefined =>
	party?.vatId !== undefined && party.taxSchemeId === undefined
		? { ...party, taxSchemeId: schemeId }
		: party;

/**
 * The document with what its specification states where the model is silent.
 * PINT A-NZ: `GST` as the tax scheme (`cac:TaxScheme/cbc:ID`) of every tax
 * category and party tax registration that names none. Self-Billing 3.0: the
 * self-billed type code (BT-3), 389 or 261. A BIS Billing document is returned
 * as it is, so its defaults stay the serializer's.
 */
export const applySpecificationDefaults = (doc: UblInvoice): UblInvoice => {
	const specification = documentSpecification(doc);
	if (specification === "peppol-bis-selfbilling-3") {
		return doc.invoiceTypeCode === undefined
			? {
					...doc,
					invoiceTypeCode:
						doc.documentType === "CreditNote"
							? SELF_BILLED_CREDIT_NOTE_TYPE_CODE
							: SELF_BILLED_INVOICE_TYPE_CODE,
				}
			: doc;
	}
	if (specification !== "pint-aunz") return doc;
	const scheme = GST_TAX_SCHEME_ID;
	return {
		...doc,
		seller: partyWithScheme(doc.seller, scheme) ?? doc.seller,
		buyer: partyWithScheme(doc.buyer, scheme) ?? doc.buyer,
		taxRepresentative: partyWithScheme(doc.taxRepresentative, scheme),
		lines: doc.lines.map((line) => ({
			...line,
			taxCategory: withScheme(line.taxCategory, scheme),
		})),
		...(doc.allowanceCharges
			? {
					allowanceCharges: doc.allowanceCharges.map((item) => ({
						...item,
						taxCategory: withScheme(item.taxCategory, scheme),
					})),
				}
			: {}),
		taxTotal: {
			...doc.taxTotal,
			subtotals: doc.taxTotal.subtotals.map((subtotal) => ({
				...subtotal,
				category: withScheme(subtotal.category, scheme),
			})),
		},
	};
};
