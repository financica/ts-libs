import { planAccounts } from "./plan.js";
import type { UkAccountsFinding, UkAccountsInput } from "./types.js";

/**
 * Every finding on the input, before rendering: errors (which make
 * `renderAccountsIxbrl` refuse) and warnings. An empty list means the input
 * renders.
 */
export function validateAccounts(input: UkAccountsInput): UkAccountsFinding[] {
	return planAccounts(input).findings;
}
