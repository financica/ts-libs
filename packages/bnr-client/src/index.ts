/**
 * Public entry point for @financica/bnr-client: the National Bank of
 * Romania's reference exchange rates, from its public XML feed.
 */

export { BnrClient, FIRST_YEAR } from "./client.js";
export type { BnrClientOptions, FetchLike } from "./client.js";
export { BnrApiError, BnrError, BnrParseError } from "./errors.js";
export { parseBnrRates } from "./parse.js";
export { QUOTE_CURRENCY } from "./types.js";
export type { BnrRate, BnrRateSeries, IsoDate } from "./types.js";
