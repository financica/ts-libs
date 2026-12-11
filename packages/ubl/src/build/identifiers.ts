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
 * Peppol directory lists this party as `9925:be0206582284`). Returns `undefined`
 * when the country has no VAT EAS scheme or the input is empty.
 */
export const resolveVatEndpoint = (params: {
	vatNumber: string | null | undefined;
	countryCode?: string | null | undefined;
}): UblEndpoint | undefined => {
	const value = normalizeString(params.vatNumber);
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
 * receiver lookup will accept, in priority order, de-duplicated.
 *
 * Stripe stores a customer's VAT number without a Peppol scheme (e.g.
 * `BE0206582284`), but a participant lookup needs the qualified identifier
 * (`9925:BE0206582284`). This attaches the right scheme:
 *
 *   1. an explicit Peppol ID (already `scheme:value`) — passed through as-is;
 *   2. a GLN under EAS `0088`;
 *   3. for Belgium, the enterprise number (VAT digits without the `BE` prefix)
 *      under EAS `0208`, ahead of the VAT scheme: Belgium mandates `0208`, and
 *      a stale `9925` left at a previous access point must not win the lookup;
 *   4. the VAT number under its country's VAT EAS scheme (see
 *      {@link resolveVatEndpoint}); for Sweden, Norway and Denmark, whose VAT
 *      schemes were withdrawn, the company number inside the VAT number
 *      (`0007`, `0192`, `0184`);
 *   5. a generic tax/registration number under its country's company-ID scheme.
 *
 * `countryCode` (the customer's country, when known) disambiguates schemes for
 * identifiers that don't carry a country prefix (GLN, plain tax numbers).
 */
export const listPeppolReceiverIdentifierCandidates = (
	customer: Partial<CustomerTaxIdentifiers>,
	countryCode?: string | null,
): string[] => {
	const candidates: string[] = [];
	const add = (id: { scheme?: string | undefined; value: string } | undefined) => {
		if (id?.scheme && id.value) candidates.push(`${id.scheme}:${id.value}`);
	};

	// 1. An explicit Peppol ID already carries its own scheme.
	const peppol = normalizeString(customer.peppolID);
	if (peppol) candidates.push(peppol);

	// 2. GLN → EAS 0088 (Global Location Number).
	const gln = normalizeString(customer.glnNumber);
	if (gln) add({ scheme: "0088", value: normalizeParticipantValue("0088", gln) });

	// 3. Belgium: the enterprise number under EAS 0208 (the VAT digits without
	// the `BE` prefix) comes first. It is the identifier Belgium mandates, so a
	// party registered under both is addressed where it is required to be, and
	// a 9925 left behind at a former access point cannot capture the document.
	const vat = resolveVatEndpoint({ vatNumber: customer.vatNumber, countryCode });
	if (vat?.scheme === "9925") {
		add(
			buildCompanyId({
				countryCode: "BE",
				companyNumber: customer.vatNumber ?? null,
			}),
		);
	}

	// 4. VAT number → the country's VAT EAS scheme (e.g. BE → 9925), the
	// fallback for parties registered only under it.
	add(vat);

	// 4b. Sweden has no VAT scheme left (SE:VAT 9955 is withdrawn); a Swedish VAT
	// number is the organisationsnummer + `01`, registered under EAS 0007.
	const compactVat = (customer.vatNumber ?? "")
		.replace(/[^A-Za-z0-9]/g, "")
		.toUpperCase();
	const swedishOrgNumber = /^SE(\d{10})01$/.exec(compactVat)?.[1];
	if (swedishOrgNumber) add({ scheme: "0007", value: swedishOrgNumber });

	// 4c. Norway likewise (NO:VAT 9909 is withdrawn): a Norwegian VAT number is
	// the organisasjonsnummer + `MVA`, registered under EAS 0192. Stripe's
	// `no_vat` type stores it without the `NO` prefix (`123456789MVA`), so the
	// prefix is optional, and a bare `…MVA` counts only for a Norwegian customer.
	const norwegianOrgNumber = /^(NO)?(\d{9})MVA$/.exec(compactVat);
	if (
		norwegianOrgNumber?.[2] &&
		(norwegianOrgNumber[1] || countryCode?.toUpperCase() === "NO")
	) {
		add({ scheme: "0192", value: norwegianOrgNumber[2] });
	}

	// 4d. Denmark (DK:VAT 9902 is withdrawn): the VAT number is `DK` + the CVR
	// number, registered under EAS 0184.
	const danishCvr = /^DK(\d{8})$/.exec(compactVat)?.[1];
	if (danishCvr) add({ scheme: "0184", value: danishCvr });

	// 5. A generic tax/registration number → its country's company-ID scheme.
	const tax = normalizeString(customer.taxNumber);
	if (tax)
		add(buildCompanyId({ countryCode: countryCode ?? null, companyNumber: tax }));

	return Array.from(new Set(candidates));
};
