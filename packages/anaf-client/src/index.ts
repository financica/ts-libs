/**
 * Public entry point for @financica/anaf-client: Romanian tax identifiers
 * (CUI) and ANAF's public taxpayer lookup.
 */

export { AnafClient, MAX_CUIS_PER_REQUEST } from "./client.js";
export type { AnafClientOptions, FetchLike } from "./client.js";
export { cuiFromVatNumber, cuiToVatNumber, isValidCui, normalizeCui } from "./cui.js";
export { AnafApiError, AnafError } from "./errors.js";
export { parseAnafTaxpayer } from "./parse.js";
export type {
	AnafAddress,
	AnafTaxpayer,
	AnafTaxpayerLookup,
	AnafVatPeriod,
	IsoDate,
} from "./types.js";
