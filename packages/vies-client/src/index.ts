/**
 * Public entry point for @financica/vies-client: the European Commission's
 * VIES check of EU VAT numbers.
 */

export { ViesClient } from "./client.js";
export type { CheckVatNumberOptions, FetchLike, ViesClientOptions } from "./client.js";
export {
	parseViesVatNumber,
	toViesCountryCode,
	toViesNumber,
	VIES_COUNTRY_CODES,
} from "./country.js";
export type { ViesCountryCode } from "./country.js";
export { ViesApiError, ViesError, ViesRefusalError } from "./errors.js";
export type { ViesVatCheck } from "./types.js";
