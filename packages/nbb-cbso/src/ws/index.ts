/**
 * `@financica/nbb-cbso/ws`: client for the Central Balance Sheet Office's
 * Authentic Data Query and Daily Extracts web services.
 */

export { NbbCbsoClient } from "./client.js";
export type { FetchLike, NbbCbsoClientOptions } from "./client.js";
export type {
	DailyDepositReference,
	DepositAddress,
	DepositFormat,
	DepositReference,
} from "./types.js";
export { NbbCbsoApiError, NbbCbsoError } from "../errors.js";
