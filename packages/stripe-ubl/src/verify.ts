import {
	UblBuildError,
	type UblMonetaryTotal,
	type UblTaxTotal,
} from "@financica/ubl/build";

// The last step of every build, and deliberately not part of how the document
// is computed: it reads the finished totals and holds them against the figures
// Stripe itself reports for the document. Whatever the builders above get
// wrong, now or after a later change, a document that disagrees with Stripe by
// a cent does not leave this package.

const toCents = (amount: number | undefined): number => Math.round((amount ?? 0) * 100);

const formatCents = (cents: number): string => (cents / 100).toFixed(2);

/**
 * Refuse a document whose lines were not all retrieved. Stripe returns the
 * first ten lines with a document and the rest by pagination; building from
 * the first page would state the document's totals over a part of its lines.
 *
 * @throws {UblBuildError} when `lines.has_more` is set.
 */
export const assertAllLinesRetrieved = (
	label: string,
	lines: { has_more?: boolean } | null | undefined,
): void => {
	if (lines?.has_more) {
		throw new UblBuildError(
			`${label} has more lines than were retrieved: fetch them all before building (retrieveStripeInvoiceForUbl and retrieveStripeCreditNoteForUbl do)`,
		);
	}
};

export interface AssertTotalsMatchStripeParams {
	/** Names the document in the error, e.g. `Stripe invoice INV-001`. */
	label: string;
	taxTotal: UblTaxTotal;
	monetaryTotal: UblMonetaryTotal;
	/** Stripe's `total`, in cents. */
	totalCents: number;
	/** Stripe's `total_excluding_tax`, in cents, when it reports one. */
	totalExcludingTaxCents: number | null | undefined;
	/** The tax the document states, for the error: `VAT` (default) or `GST`. */
	taxName?: string;
}

/**
 * Hold the built totals against Stripe's own: the net (BT-109), the tax
 * (BT-110) and the gross (BT-112) must each be Stripe's figure to the cent.
 *
 * @throws {UblBuildError} naming the first total that differs.
 */
export const assertTotalsMatchStripe = (
	params: AssertTotalsMatchStripeParams,
): void => {
	const { label, taxTotal, monetaryTotal, totalCents, totalExcludingTaxCents } =
		params;
	const tax = params.taxName ?? "VAT";
	const differs = (what: string, builtCents: number, stripeCents: number) =>
		new UblBuildError(
			`${label}: the ${what} of the UBL document (${formatCents(builtCents)}) is not Stripe's (${formatCents(stripeCents)})`,
		);

	if (totalExcludingTaxCents != null) {
		const net = toCents(monetaryTotal.taxExclusiveAmount);
		if (net !== totalExcludingTaxCents) {
			throw differs(`total excluding ${tax}`, net, totalExcludingTaxCents);
		}
		const vat = toCents(taxTotal.taxAmount);
		if (vat !== totalCents - totalExcludingTaxCents) {
			throw differs(tax, vat, totalCents - totalExcludingTaxCents);
		}
	}
	const gross = toCents(monetaryTotal.taxInclusiveAmount);
	if (gross !== totalCents) {
		throw differs(`total including ${tax}`, gross, totalCents);
	}
};
