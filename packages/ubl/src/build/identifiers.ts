import {
	listPeppolParticipantCandidates,
	prefixVatNumber,
} from "@financica/peppol/candidates";
import { getPeppolIdentifierSchemes } from "@financica/peppol/countries";
import {
	countryFromVatNumber,
	normalizeParticipantValue,
} from "@financica/peppol/identifiers";
import type { UblCompanyId, UblEndpoint } from "../types";
import { compact, normalizeString } from "./utils";

const normalizeBelgianCompanyNumber = (value: string | null | undefined) => {
	if (!value) return "";
	// EAS 0208 (BE:EN) is 10 bare digits, so the printed dots are decoration.
	return normalizeParticipantValue("0208", value).toUpperCase().replace(/^BE/, "");
};

/**
 * Strip whitespace/punctuation from a country-specific company number.
 * For Belgium, also strips an optional `BE` prefix.
 */
export const normalizeCompanyNumberForCountry = (
	countryCode: string | null | undefined,
	companyNumber: string | null | undefined,
) => {
	if (!companyNumber) return "";
	const upper = countryCode?.trim().toUpperCase() ?? "";
	if (upper === "BE") return normalizeBelgianCompanyNumber(companyNumber);
	return companyNumber.trim();
};

/**
 * Peppol/ISO 6523 ICD scheme for a legal registration number
 * (`cac:PartyLegalEntity/cbc:CompanyID/@schemeID`), e.g. BE → `0208`
 * (enterprise number), NL → `0106` (KvK), FR → `0002` (SIRENE). The table is
 * `@financica/peppol`'s country profiles.
 *
 * Falls back to inspecting the number's country prefix (e.g. `BE0793904121`).
 * Returns `undefined` when the scheme can't be determined, in which case the
 * CompanyID is emitted without a `schemeID` attribute.
 */
export const resolveCompanyIdScheme = (params: {
	countryCode: string | null;
	companyNumber: string | null;
}): string | undefined => {
	const companyNumber = normalizeString(params.companyNumber);
	if (!companyNumber) return undefined;

	const fromCountry =
		getPeppolIdentifierSchemes(params.countryCode)?.companyIdentifierScheme ??
		undefined;
	if (fromCountry) return fromCountry;

	// Only sniffing the country prefix, e.g. `BE0793904121` → `BE`.
	const prefix = companyNumber
		.replace(/[^A-Za-z]/g, "")
		.toUpperCase()
		.slice(0, 2);
	return getPeppolIdentifierSchemes(prefix)?.companyIdentifierScheme ?? undefined;
};

/**
 * Build the `cac:PartyLegalEntity/cbc:CompanyID` value for a party, with the
 * country-appropriate ICD scheme when known. Returns `undefined` when there is no
 * company number.
 */
export const buildCompanyId = (params: {
	countryCode: string | null;
	companyNumber: string | null;
}): UblCompanyId | undefined => {
	const normalized = normalizeString(
		normalizeCompanyNumberForCountry(params.countryCode, params.companyNumber),
	);
	if (!normalized) return undefined;
	return compact({
		value: normalized,
		scheme: resolveCompanyIdScheme({
			countryCode: params.countryCode,
			companyNumber: normalized,
		}),
	});
};

/**
 * Resolve the Peppol participant identifier for a VAT number, deriving the EAS
 * scheme from the number's own country prefix (falling back to `countryCode`).
 *
 *   `BE0206582284` → `{ scheme: "9925", value: "BE0206582284" }`
 *
 * The scheme comes from `@financica/peppol`'s country resolution, so countries
 * that route on their registry number alone (Norway, Denmark) yield `undefined`
 * here — their VAT number is not a Peppol participant identifier.
 *
 * The value keeps its country prefix, matching how participants register (the
 * Peppol directory lists this party as `9925:be0206582284`); a VAT number
 * stored without one gets `countryCode`'s (`0206582284` in BE →
 * `BE0206582284`). Returns `undefined` when the country has no VAT EAS scheme
 * or the input is empty.
 */
export const resolveVatEndpoint = (params: {
	vatNumber: string | null | undefined;
	countryCode?: string | null | undefined;
}): UblEndpoint | undefined => {
	const value = normalizeString(
		prefixVatNumber(params.vatNumber, params.countryCode),
	);
	if (!value) return undefined;

	const fromPrefix = countryFromVatNumber(value);
	const scheme =
		getPeppolIdentifierSchemes(fromPrefix)?.vatIdentifierScheme ??
		getPeppolIdentifierSchemes(params.countryCode)?.vatIdentifierScheme;
	if (!scheme) return undefined;

	// Every scheme in the table is a VAT scheme, whose value carries no
	// separator, so the printed dots/spaces are dropped.
	const cleaned = normalizeParticipantValue(scheme, value).toUpperCase();
	if (!cleaned) return undefined;

	return { scheme, value: cleaned };
};

/**
 * Parse a Peppol participant identifier into a {@link UblEndpoint}.
 *
 * Accepts the canonical `scheme:value` form (e.g. `0208:0800279001`). Returns
 * `undefined` for values without an explicit scheme, since `cbc:EndpointID` requires
 * a `schemeID` and guessing one would mis-route the document.
 */
export const parsePeppolEndpoint = (
	peppolId: string | null | undefined,
): UblEndpoint | undefined => {
	const normalized = normalizeString(peppolId);
	if (!normalized) return undefined;
	const separatorIndex = normalized.indexOf(":");
	if (separatorIndex <= 0) return undefined;
	const scheme = normalized.slice(0, separatorIndex).trim();
	const value = normalized.slice(separatorIndex + 1).trim();
	if (!scheme || !value) return undefined;
	return { scheme, value };
};

export interface CustomerTaxIdentifiers {
	peppolID: string | null;
	glnNumber: string | null;
	taxNumber: string | null;
	vatNumber: string | null;
}

/**
 * One customer tax identifier as stored by Stripe (`customer_tax_ids[]`) or an
 * equivalent `{type, value}` pair. `type` is a Stripe tax-ID type such as
 * `eu_vat`, or a custom type such as `peppol_id`; blank entries are skipped.
 */
export interface CustomerTaxIdInput {
	type: string | null | undefined;
	value: string | null | undefined;
}

const normalizeIdentifierType = (value: string | undefined) =>
	value?.toLowerCase().replace(/[^a-z0-9]+/g, "_");

/**
 * Pick the first usable Peppol identifier, GLN, VAT number, and tax number
 * from a Stripe-style `customer_tax_ids` array (`[{type, value}, …]`).
 *
 * Stripe stores VAT numbers under types like `eu_vat`, `gb_vat`, etc.
 * Peppol IDs are typically stored as a custom `peppol_id` type.
 */
export const extractCustomerTaxIdentifiers = (
	taxIds: readonly CustomerTaxIdInput[] | null | undefined,
): CustomerTaxIdentifiers => {
	let peppolID: string | null = null;
	let glnNumber: string | null = null;
	let taxNumber: string | null = null;
	let vatNumber: string | null = null;

	for (const entry of taxIds ?? []) {
		const type = normalizeIdentifierType(normalizeString(entry.type));
		const value = normalizeString(entry.value);
		if (!type || !value) continue;

		if (!peppolID && type.includes("peppol")) {
			peppolID = value;
			continue;
		}
		if (!glnNumber && type.includes("gln")) {
			glnNumber = value;
			continue;
		}
		if (!vatNumber && type.includes("vat")) {
			vatNumber = value;
			continue;
		}
		// A New Zealand GST number is the buyer's tax registration (BT-48), a
		// separate number from its NZBN.
		if (type === "nz_gst") {
			if (!vatNumber) vatNumber = value;
			continue;
		}
		// Australia's ARN is a tax office reference, neither the ABN nor a
		// registration number a document can state.
		if (type === "au_arn") continue;
		// Any other typed id (ca_gst_hst, au_abn, us_ein, ...) is a registration
		// number: it goes to BT-30, not BT-31. An ABN is Australia's, under 0151.
		if (!taxNumber) taxNumber = value;
	}

	return { peppolID, glnNumber, taxNumber, vatNumber };
};

/**
 * Build the fully-qualified Peppol participant identifiers (`scheme:value`) a
 * receiver lookup will accept, in priority order, de-duplicated:
 *
 *   1. an explicit Peppol ID (already `scheme:value`), passed through as-is;
 *   2. a GLN under EAS `0088`;
 *   3. the VAT and tax/registration numbers under the schemes the country's
 *      profile names, from `@financica/peppol`'s
 *      `listPeppolParticipantCandidates`: the preferred address, the company
 *      scheme (also read out of the VAT number, so a Belgian VAT number is
 *      tried under `0208` before the legacy `9925`), then the VAT scheme.
 *
 * `countryCode` (the customer's country, when known) disambiguates schemes for
 * identifiers that don't carry a country prefix.
 */
export const listPeppolReceiverIdentifierCandidates = (
	customer: Partial<CustomerTaxIdentifiers>,
	countryCode?: string | null,
): string[] => {
	const candidates: string[] = [];

	const peppol = normalizeString(customer.peppolID);
	if (peppol) candidates.push(peppol);

	const gln = normalizeString(customer.glnNumber);
	if (gln) candidates.push(`0088:${normalizeParticipantValue("0088", gln)}`);

	for (const { scheme, value } of listPeppolParticipantCandidates({
		country: countryCode,
		vatNumber: customer.vatNumber,
		companyNumber: customer.taxNumber,
	})) {
		candidates.push(`${scheme}:${value}`);
	}

	return Array.from(new Set(candidates));
};
