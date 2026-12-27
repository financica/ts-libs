/**
 * The member states VIES answers for, by the prefix their VAT numbers carry:
 * the EU's 27, with Greece as `EL` (its VAT prefix, not its ISO code), and
 * Northern Ireland as `XI` for trade in goods under the Windsor Framework.
 */
export const VIES_COUNTRY_CODES = [
	"AT",
	"BE",
	"BG",
	"CY",
	"CZ",
	"DE",
	"DK",
	"EE",
	"EL",
	"ES",
	"FI",
	"FR",
	"HR",
	"HU",
	"IE",
	"IT",
	"LT",
	"LU",
	"LV",
	"MT",
	"NL",
	"PL",
	"PT",
	"RO",
	"SE",
	"SI",
	"SK",
	"XI",
] as const;

export type ViesCountryCode = (typeof VIES_COUNTRY_CODES)[number];

const VIES_COUNTRIES: ReadonlySet<string> = new Set(VIES_COUNTRY_CODES);

/**
 * The VIES prefix for a country code or VAT prefix, or `null` when VIES does
 * not cover it. Greece's ISO code `GR` maps to `EL`: VIES refuses `GR` as
 * invalid input.
 */
export const toViesCountryCode = (code: string): ViesCountryCode | null => {
	const upper = code.trim().toUpperCase();
	const prefix = upper === "GR" ? "EL" : upper;
	return VIES_COUNTRIES.has(prefix) ? (prefix as ViesCountryCode) : null;
};

/**
 * Split a VAT number as people write it ("BE 0417.497.106", "gr094014201")
 * into its VIES prefix and the number VIES expects, or `null` when the prefix
 * is not one VIES covers or nothing follows it. Does not check the number.
 */
export const parseViesVatNumber = (
	vatNumber: string,
): { countryCode: ViesCountryCode; number: string } | null => {
	const compact = vatNumber.toUpperCase().replace(/[^A-Z0-9]/g, "");
	const countryCode = toViesCountryCode(compact.slice(0, 2));
	const number = compact.slice(2);
	return countryCode && number ? { countryCode, number } : null;
};

/**
 * The national part of a VAT number for `countryCode`, separators removed and
 * a leading copy of the prefix (or `GR` for Greece) dropped.
 */
export const toViesNumber = (countryCode: ViesCountryCode, number: string): string => {
	const compact = number.toUpperCase().replace(/[^A-Z0-9]/g, "");
	const prefixes = countryCode === "EL" ? ["EL", "GR"] : [countryCode];
	const prefix = prefixes.find((candidate) => compact.startsWith(candidate));
	return prefix ? compact.slice(prefix.length) : compact;
};
