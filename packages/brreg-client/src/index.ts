/**
 * Public entry point for @financica/brreg-client: Norwegian organisation
 * numbers and the Brønnøysund Register Centre's entity register.
 */

export { BrregClient } from "./client.js";
export type { BrregClientOptions, FetchLike } from "./client.js";
export { BrregApiError, BrregError } from "./errors.js";
export {
	isValidOrganisationNumber,
	normalizeOrganisationNumber,
	organisationNumberToVatNumber,
} from "./organisation-number.js";
export { parseBrregDeletedEntity, parseBrregEntity } from "./parse.js";
export type {
	BrregAddress,
	BrregCode,
	BrregDeletedEntity,
	BrregEntity,
	IsoDate,
} from "./types.js";
