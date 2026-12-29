/**
 * The participant identifiers to probe for a business, built from its
 * country's profile rather than per-country rules: the country's preferred
 * address first, then its company scheme, then its VAT scheme, with legacy
 * schemes last.
 *
 * Free of Node built-ins, so it is safe to import in a browser bundle.
 */

import {
	getCountryEInvoicingProfile,
	getCountryTaxScheme,
	getPeppolIdentifierSchemes,
	isLegacyPeppolScheme,
} from "./countries";
import { countryFromVatNumber, normalizeParticipantValue } from "./identifiers";

export interface PeppolParticipantCandidate {
	/** ISO 6523 ICD / Peppol EAS code. */
	scheme: string;
	/** Identifier value, normalized for its scheme. */
	value: string;
	/** A superseded scheme, still looked up (Belgium's `9925`). */
	legacy: boolean;
}

/**
 * VAT number prefixes that differ from the ISO 3166-1 alpha-2 country code.
 * Inverse of the prefix table `countryFromVatNumber` reads.
 */
const COUNTRY_TO_VAT_PREFIX: Record<string, string> = { GR: "EL" };

const compactUpper = (value: string) =>
	value.replace(/[^A-Za-z0-9]/g, "").toUpperCase();

/**
 * A VAT number with its country prefix, which BR-CO-09 and participant ids
 * require: a value that starts with a digit gets the country's prefix (Greece
 * writes `EL`); a value with letters in front is left as it is. A GST
 * identifier has no prefix (Australia's is the ABN, New Zealand's the GST
 * number), so it stays bare. Returns null for empty input.
 */
export const prefixVatNumber = (
	vatNumber: string | null | undefined,
	country: string | null | undefined,
): string | null => {
	const vat = vatNumber?.trim();
	if (!vat) return null;
	const code = country?.trim().toUpperCase();
	if (!code || !/^\d/.test(vat) || getCountryTaxScheme(code) === "GST") return vat;
	return `${COUNTRY_TO_VAT_PREFIX[code] ?? code}${vat}`;
};

/** A company number without separators or a leading copy of its country's VAT prefix. */
const normalizeCompanyNumber = (companyNumber: string, country: string | null) => {
	const compact = compactUpper(companyNumber);
	const prefix = country ? (COUNTRY_TO_VAT_PREFIX[country] ?? country) : null;
	return prefix && compact.startsWith(prefix) && /\d/.test(compact.slice(2, 3))
		? compact.slice(2)
		: compact;
};

/** The company number inside a VAT number, when the country's profile places it. */
const companyNumberFromVat = (vatCore: string, country: string): string | null => {
	const profile = getCountryEInvoicingProfile(country);
	const slot = profile?.companyNumberInVat;
	if (!slot) return null;
	const value = vatCore.slice(slot.start, slot.start + slot.length);
	return /^\d+$/.test(value) && value.length === profile.companyNumberLength
		? value
		: null;
};

/**
 * Every participant id a business may be registered under, in probe order,
 * de-duplicated: the country's preferred address, the company scheme (from
 * `companyNumber`, else the company number inside the VAT number), then the
 * VAT scheme, with legacy schemes last.
 *
 * The VAT number's own prefix names its country, falling back to `country`,
 * which also prefixes a VAT number typed without one. A company number takes
 * `country`, falling back to a prefix it carries (`BE0793904121`).
 */
export const listPeppolParticipantCandidates = (input: {
	country?: string | null | undefined;
	vatNumber?: string | null | undefined;
	companyNumber?: string | null | undefined;
}): PeppolParticipantCandidate[] => {
	const country = input.country?.trim().toUpperCase() || null;

	const prefixedVat = prefixVatNumber(input.vatNumber, country);
	const vatNumber = prefixedVat ? compactUpper(prefixedVat) : null;
	const vatCountry = (vatNumber && countryFromVatNumber(vatNumber)) ?? country;

	const rawCompany = input.companyNumber?.trim() || null;
	const companyCountry =
		country ?? (rawCompany ? countryFromVatNumber(rawCompany) : null);
	const companyNumber = rawCompany
		? normalizeCompanyNumber(rawCompany, companyCountry)
		: null;

	const candidates: PeppolParticipantCandidate[] = [];
	const add = (scheme: string | null | undefined, value: string | null) => {
		if (!scheme || !value) return;
		const normalized = normalizeParticipantValue(scheme, value);
		if (normalized) {
			candidates.push({
				scheme,
				value: normalized,
				legacy: isLegacyPeppolScheme(scheme),
			});
		}
	};

	const companySchemes = getPeppolIdentifierSchemes(companyCountry);
	const vatSchemes = getPeppolIdentifierSchemes(vatCountry);
	const derivedCompany =
		vatNumber && vatCountry
			? companyNumberFromVat(vatNumber.slice(2), vatCountry)
			: null;

	for (const [schemes, company, vat] of [
		[companySchemes, companyNumber, null],
		[vatSchemes, derivedCompany, vatNumber],
	] as const) {
		const preferred = schemes?.preferredAddress;
		if (preferred) {
			add(
				preferred.scheme,
				preferred.valueFrom === "companyNumber" ? company : vat,
			);
		}
	}
	add(companySchemes?.companyIdentifierScheme, companyNumber);
	add(vatSchemes?.companyIdentifierScheme, derivedCompany);
	add(vatSchemes?.vatIdentifierScheme, vatNumber);

	const seen = new Set<string>();
	const unique = candidates.filter((candidate) => {
		const key = `${candidate.scheme}:${candidate.value}`.toLowerCase();
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
	return [
		...unique.filter((candidate) => !candidate.legacy),
		...unique.filter((candidate) => candidate.legacy),
	];
};

/**
 * The participant ids a typed lookup identifier names, in probe order: a
 * participant id (`0208:0123456789`, optionally with the
 * `iso6523-actorid-upis::` prefix) as-is; otherwise the identifier read as a
 * VAT number and, when it has the country's company-number length, as a
 * company number (a Belgian enterprise number is both). A number neither
 * reading resolves is tried under the country's company scheme, which covers
 * identifiers such as a Finnish OVT code. Empty when nothing resolves.
 */
export const listPeppolLookupCandidates = (
	identifier: string,
	country?: string | null,
): PeppolParticipantCandidate[] => {
	const trimmed = identifier.trim().replace(/^iso6523-actorid-upis::/i, "");
	const colon = trimmed.indexOf(":");
	if (colon >= 0) {
		const scheme = trimmed.slice(0, colon).trim();
		const value = trimmed.slice(colon + 1).trim();
		return scheme && value
			? [{ scheme, value, legacy: isLegacyPeppolScheme(scheme) }]
			: [];
	}

	const code = country?.trim().toUpperCase() || null;
	if (countryFromVatNumber(trimmed) || !code) {
		return listPeppolParticipantCandidates({ country: code, vatNumber: trimmed });
	}

	const profile = getCountryEInvoicingProfile(code);
	const length = compactUpper(trimmed).length;
	const asCompany =
		profile?.companyNumberLength != null && profile.companyNumberLength === length;
	const asVat = !asCompany || profile?.companyNumberInVat?.start === 0;
	const candidates = listPeppolParticipantCandidates({
		country: code,
		companyNumber: asCompany ? trimmed : null,
		vatNumber: asVat ? trimmed : null,
	});
	if (candidates.length > 0) return candidates;
	return listPeppolParticipantCandidates({ country: code, companyNumber: trimmed });
};
