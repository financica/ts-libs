/**
 * The countries a Peppol participant lookup addresses, each with an example
 * identifier a user would type (format only), for a country picker and an
 * input placeholder.
 *
 * Which schemes a lookup probes is not here: that is each country's profile
 * (`getPeppolIdentifierSchemes`, `./countries`), and
 * `listPeppolParticipantCandidates` (`./candidates`) builds the identifiers.
 *
 * Free of Node built-ins, so it is safe to import in a browser bundle.
 */

export interface PeppolCountry {
	/** ISO 3166-1 alpha-2 country code. */
	country: string;
	/** Example identifier (format only), e.g. for an input placeholder. */
	example: string;
}

export const PEPPOL_COUNTRIES: readonly PeppolCountry[] = [
	{ country: "AT", example: "ATU12345678" },
	{ country: "AU", example: "51824753556" },
	{ country: "BE", example: "0123456789" },
	{ country: "BG", example: "BG123456789" },
	{ country: "CH", example: "CHE123456789" },
	{ country: "CY", example: "CY12345678X" },
	{ country: "CZ", example: "CZ12345678" },
	{ country: "DE", example: "DE123456789" },
	{ country: "DK", example: "12345678" },
	{ country: "EE", example: "EE123456789" },
	{ country: "ES", example: "ESA12345678" },
	{ country: "FI", example: "003712345678" },
	{ country: "FR", example: "FR40303265045" },
	{ country: "GB", example: "GB123456789" },
	{ country: "GR", example: "EL123456789" },
	{ country: "HR", example: "HR12345678901" },
	{ country: "HU", example: "HU12345678" },
	{ country: "IE", example: "IE1234567X" },
	{ country: "IT", example: "12345678901" },
	{ country: "LT", example: "LT123456789" },
	{ country: "LU", example: "LU12345678" },
	{ country: "LV", example: "LV12345678901" },
	{ country: "MT", example: "MT12345678" },
	{ country: "NL", example: "NL123456789B01" },
	{ country: "NO", example: "915933149" },
	{ country: "NZ", example: "9429041234563" },
	{ country: "PL", example: "PL1234567890" },
	{ country: "PT", example: "PT123456789" },
	{ country: "RO", example: "RO1234567890" },
	{ country: "SE", example: "5561234567" },
	{ country: "SI", example: "SI12345678" },
	{ country: "SK", example: "SK1234567890" },
];
