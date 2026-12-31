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
	type PeppolIdentifierSchemes,
} from "./countries";
import {
	buildParticipantId,
	compactIdentifier,
	countryFromVatNumber,
	hasVatPrefix,
	normalizeParticipantValue,
	splitParticipantId,
	vatPrefixForCountry,
} from "./identifiers";

export interface PeppolParticipantCandidate {
	/** ISO 6523 ICD / Peppol EAS code. */
	scheme: string;
	/** Identifier value, normalized for its scheme. */
	value: string;
	/** A superseded scheme, still looked up (Belgium's `9925`). */
	legacy: boolean;
}

/**
 * A VAT number with its country prefix, which BR-CO-09 and participant ids
 * require: a value without a registered prefix gets the country's (Greece
 * writes `EL`; an Austrian core starts with `U`, so a leading letter is not a
 * prefix). A GST identifier has no prefix (Australia's is the ABN, New
 * Zealand's the GST number), so it stays bare. Returns null for empty input.
 */
export const prefixVatNumber = (
	vatNumber: string | null | undefined,
	country: string | null | undefined,
): string | null => {
	const vat = vatNumber?.trim();
	if (!vat) return null;
	const code = country?.trim().toUpperCase();
	if (!code || hasVatPrefix(vat) || getCountryTaxScheme(code) === "GST") return vat;
	return `${vatPrefixForCountry(code)}${vat}`;
};

/**
 * A company number as its country's company scheme writes it: separators
 * dropped where the scheme's structure has none (`normalizeParticipantValue`)
 * and a leading copy of the country's VAT prefix removed (`BE0793.904.121` in
 * BE → `0793904121`). A country without a company scheme keeps the number as
 * typed, trimmed (German Handelsregister numbers carry spaces).
 */
export const normalizeCompanyNumber = (
	companyNumber: string,
	country: string | null | undefined,
): string => {
	const scheme = getPeppolIdentifierSchemes(country)?.companyIdentifierScheme;
	const value = scheme
		? normalizeParticipantValue(scheme, companyNumber)
		: companyNumber.trim();
	const prefix = country ? vatPrefixForCountry(country) : null;
	return prefix &&
		value.toUpperCase().startsWith(prefix) &&
		/^\d/.test(value.slice(2))
		? value.slice(2)
		: value;
};

/**
 * The company number inside a VAT number, where the country's profile places
 * it (`companyNumberInVat`): `BE0206582284` → `0206582284`, `SE556677889901`
 * → `5566778899`, `FR40303265045` → `303265045`. Null when the profile does
 * not place it or the VAT number does not have that shape.
 */
export const companyNumberFromVatNumber = (
	vatNumber: string,
	country?: string | null,
): string | null => {
	const vat = compactIdentifier(prefixVatNumber(vatNumber, country) ?? "");
	const owner = countryFromVatNumber(vat) ?? country;
	const profile = getCountryEInvoicingProfile(owner);
	const slot = profile?.companyNumberInVat;
	const length = profile?.companyNumberLength;
	if (!slot || !length) return null;
	const core = vat.slice(2);
	const suffix = slot.suffix ?? "";
	const value = core.slice(slot.offset, slot.offset + length);
	return core.length === slot.offset + length + suffix.length &&
		core.endsWith(suffix) &&
		/^\d+$/.test(value)
		? value
		: null;
};

/**
 * The VAT number a company number makes, where the VAT core is the company
 * number plus a fixed suffix (`companyNumberInVat` at offset 0): Belgium
 * `0206582284` → `BE0206582284`, Norway → `NO…MVA`, Sweden → `SE…01`, Denmark,
 * Finland. Null elsewhere (a French VAT key is computed, not fixed) and for a
 * number of the wrong length.
 */
export const vatNumberFromCompanyNumber = (
	companyNumber: string,
	country: string | null | undefined,
): string | null => {
	const profile = getCountryEInvoicingProfile(country);
	const slot = profile?.companyNumberInVat;
	const company = normalizeCompanyNumber(companyNumber, country);
	if (!country || slot?.offset !== 0 || !/^\d+$/.test(company)) return null;
	if (company.length !== profile?.companyNumberLength) return null;
	return `${vatPrefixForCountry(country)}${company}${slot.suffix ?? ""}`;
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
	const vatNumber = prefixedVat ? compactIdentifier(prefixedVat) : null;
	const vatCountry = (vatNumber && countryFromVatNumber(vatNumber)) ?? country;
	const derivedCompany = vatNumber ? companyNumberFromVatNumber(vatNumber) : null;

	const rawCompany = input.companyNumber?.trim() || null;
	const companyCountry = country ?? (rawCompany && countryFromVatNumber(rawCompany));
	const companyNumber = rawCompany
		? normalizeCompanyNumber(rawCompany, companyCountry)
		: null;

	const candidates: PeppolParticipantCandidate[] = [];
	const seen = new Set<string>();
	const add = (scheme: string | null | undefined, value: string | null) => {
		if (!scheme || !value) return;
		const normalized = normalizeParticipantValue(scheme, value);
		const key = buildParticipantId(scheme, normalized).toLowerCase();
		if (!normalized || seen.has(key)) return;
		seen.add(key);
		candidates.push({
			scheme,
			value: normalized,
			legacy: isLegacyPeppolScheme(scheme),
		});
	};
	const addPreferred = (
		schemes: PeppolIdentifierSchemes | null,
		company: string | null,
		vat: string | null,
	) => {
		const preferred = schemes?.preferredAddress;
		if (preferred) {
			add(
				preferred.scheme,
				preferred.valueFrom === "companyNumber" ? company : vat,
			);
		}
	};
	// The company scheme's value: the company number, behind the profile's
	// prefix when it has one (Finland's OVT is `0037` + the Y-tunnus).
	const addCompany = (
		schemes: PeppolIdentifierSchemes | null,
		owner: string | null,
		company: string | null,
	) => {
		const profile = getCountryEInvoicingProfile(owner);
		const prefix =
			company && company.length === profile?.companyNumberLength
				? (profile.companyIdentifierPrefix ?? "")
				: "";
		add(schemes?.companyIdentifierScheme, company && `${prefix}${company}`);
	};

	const companySchemes = getPeppolIdentifierSchemes(companyCountry);
	const vatSchemes = getPeppolIdentifierSchemes(vatCountry);
	addPreferred(companySchemes, companyNumber, null);
	addPreferred(vatSchemes, derivedCompany, vatNumber);
	addCompany(companySchemes, companyCountry, companyNumber);
	addCompany(vatSchemes, vatCountry, derivedCompany);
	add(vatSchemes?.vatIdentifierScheme, vatNumber);

	// Stable, so legacy schemes move last without reordering the rest.
	return candidates.sort((a, b) => Number(a.legacy) - Number(b.legacy));
};

/**
 * The participant ids a typed lookup identifier names, in probe order: a
 * participant id (`0208:0123456789`, optionally with the
 * `iso6523-actorid-upis::` prefix) as-is; otherwise the identifier read as a
 * company number when it has the country's company-number length, and as a
 * VAT number otherwise (a Belgian enterprise number, which is its VAT core,
 * reads as both). A number neither reading resolves is tried under the
 * country's company scheme, which covers a full Finnish OVT code. Empty when
 * nothing resolves.
 */
export const listPeppolLookupCandidates = (
	identifier: string,
	country?: string | null,
): PeppolParticipantCandidate[] => {
	if (identifier.includes(":")) {
		const id = splitParticipantId(identifier);
		return id ? [{ ...id, legacy: isLegacyPeppolScheme(id.scheme) }] : [];
	}

	const trimmed = identifier.trim();
	const code = country?.trim().toUpperCase() || null;
	if (hasVatPrefix(trimmed) || !code) {
		return listPeppolParticipantCandidates({ country: code, vatNumber: trimmed });
	}

	const profile = getCountryEInvoicingProfile(code);
	const slot = profile?.companyNumberInVat;
	const vatCoreIsCompanyNumber = slot?.offset === 0 && !slot.suffix;
	const asCompany =
		profile?.companyNumberLength === compactIdentifier(trimmed).length &&
		!vatCoreIsCompanyNumber;
	const candidates = listPeppolParticipantCandidates(
		asCompany
			? { country: code, companyNumber: trimmed }
			: { country: code, vatNumber: trimmed },
	);
	return candidates.length > 0 || asCompany
		? candidates
		: listPeppolParticipantCandidates({ country: code, companyNumber: trimmed });
};
