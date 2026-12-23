/**
 * The form a filing's euro amounts take: whole euros, or to the cent.
 *
 * Royal Decree of 29 April 2019 implementing the Companies and Associations
 * Code:
 *
 * - art. 3:64 §1 al. 2: the amounts of the annual accounts are expressed in
 *   euros, without decimals;
 * - art. 3:64 §1 al. 3: accounts on a standard model may be expressed in
 *   euros "soit sans décimales, soit avec deux décimales" to be filed as a
 *   structured file. One or the other, for the whole set of accounts;
 * - art. 3:75 §4: accounts presented with two decimals are rounded to whole
 *   euros on the copies the National Bank delivers.
 *
 * The NBB's technical guide (taxonomy 2022, §2.6) adds that its checks run "to
 * a precision of 10-2 €" and that it does the rounding for publication. So a
 * filer who takes figures from the books files `2` and rounds nothing; `0` is
 * for accounts that were drawn up in whole euros, each figure already whole.
 */
export type AmountDecimals = 0 | 2;

/** The finding a filing that mixes the two forms is reported under. */
export const AMOUNT_FORM_CHECK = "AR 3:64";
/** What that finding says of the amount. */
export const HAS_CENTS = "has cents, in accounts expressed in euros without decimals";

/** Whether an amount carries no cents once written to two decimals. */
export function isWholeEuros(value: number): boolean {
	return value.toFixed(2).endsWith(".00");
}

/**
 * A euro amount in the lexical form of the filing's choice: a plain minus
 * sign, no thousands separator, and either no decimal point or two decimals.
 *
 * Nothing is rounded to the euro here. Rounding one figure moves it away from
 * the sum it belongs to, and the statutory checks are equalities; an amount
 * with cents in a whole-euro filing is written as given, and
 * `validateNbbFiling` reports it.
 */
export function formatAmount(value: number, decimals: AmountDecimals): string {
	return decimals === 0 && isWholeEuros(value) ? value.toFixed(0) : value.toFixed(2);
}
