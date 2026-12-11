import {
	centsToDecimal,
	DEFAULT_UNIT_CODE,
	deriveUnitPrice,
	type PeppolBillingSpecification,
	resolveTaxCategoryFromTaxAmounts,
	roundCurrency,
	UblBuildError,
	type UblLine,
	type UblTaxCategory,
} from "@financica/ubl/build";
import type Stripe from "stripe";
import {
	getCreditNoteLineInclusiveTaxCents,
	getCreditNoteLineTaxAmounts,
	getInvoiceLineDiscountAmountCents,
	getInvoiceLineInclusiveTaxCents,
	getInvoiceLineTaxAmounts,
} from "./tax-amounts";
import { toUblPeriod } from "./period";
import { normalizeString, toNumber } from "./utils";

// Stripe gives a line *total*, not a unit price, so every line's `cac:Price` is
// derived from it by `deriveUnitPrice` (BT-146, plus BT-149 when the net doesn't
// divide evenly into cents) — which is what keeps
// `quantity × unitPrice = lineExtensionAmount` and satisfies
// PEPPOL-EN16931-R120.
//
// Line-level discounts are folded into the net amount rather than emitted as a
// separate `cac:AllowanceCharge`, which would require its own reason code under
// EN 16931.
//
// Nothing here is estimated. A line's net and tax are Stripe's cents, and its
// VAT rate is the rate on Stripe's tax rate object. Where Stripe's figures do
// not say what the rate is, or contradict it, the line cannot be built and
// `UblBuildError` says why: a document that is not sent can be fixed, one that
// states a rate or an amount Stripe never had cannot be taken back.

/**
 * A UBL line with the tax Stripe charged on it, in cents. The tax is not part
 * of the line in UBL (BT-117 is per VAT category), but the categories' tax
 * amounts are summed from it.
 */
export interface StripeUblLine {
	line: UblLine;
	taxCents: number;
}

type LineTaxAmount = {
	amount: number;
	taxability_reason?: string | null;
	tax_rate_percentage?: number | null;
};

/**
 * The single synthetic line used when a Stripe document has no line items, so
 * the UBL document still has at least one line that reconciles with the header.
 * Only an untaxed document can take it: with no lines there is no tax rate to
 * read, and a rate worked out as tax over net is not a rate (21.01%).
 */
const buildFallbackLine = (params: {
	label: string;
	description: string;
	taxBaseCents: number;
	taxCents: number;
	specification: PeppolBillingSpecification | undefined;
}): StripeUblLine => {
	const { label, description, taxBaseCents, taxCents, specification } = params;
	if (taxCents !== 0) {
		throw new UblBuildError(
			`${label} carries tax but no line items, so its VAT rate is unknown`,
		);
	}
	const net = centsToDecimal(taxBaseCents);
	return {
		line: {
			id: "1",
			description,
			quantity: 1,
			unitCode: DEFAULT_UNIT_CODE,
			lineExtensionAmount: net,
			unitPrice: net,
			taxCategory: resolveTaxCategoryFromTaxAmounts([], 0, specification),
		},
		taxCents: 0,
	};
};

/**
 * The rate Stripe says it applied to a line: the sum of its taxes' rates, or
 * `null` when any of them arrived without its expanded `tax_rate`.
 */
const declaredVatPercentage = (taxAmounts: LineTaxAmount[]): number | null => {
	let total = 0;
	for (const ta of taxAmounts) {
		if (ta.tax_rate_percentage == null) return null;
		total += ta.tax_rate_percentage;
	}
	return roundCurrency(total);
};

const formatCents = (cents: number): string => (cents / 100).toFixed(2);

/**
 * VAT category and rate of a line (BT-151, BT-152).
 *
 * The rate is the one on the Stripe tax rate, never the ratio of the line's
 * tax to its net: both are whole cents, so the ratio drifts off the real rate
 * on small amounts (13.02 on 61.98 is 21.0068%, a 21.01% that exists nowhere)
 * and splits one rate into several VAT breakdowns.
 *
 * The rate is then held against the tax Stripe charged: on a standard-rated
 * line, `net × rate` must be that tax within a cent of rounding. A rate that
 * fails this is not the one that was applied (a nominal rate on a partly
 * taxable product, a tax edited after the fact), and there is no honest
 * second guess, so the line is refused.
 *
 * The category is `specification`'s (BIS Billing 3.0 by default).
 *
 * @throws {UblBuildError} when the tax rate was not expanded on a taxed line,
 * or does not account for the tax charged, and under PINT A-NZ for a tax
 * treatment A-NZ has no category for (a reverse charge).
 */
export const resolveLineTaxCategory = (
	label: string,
	taxAmounts: LineTaxAmount[],
	netCents: number,
	specification?: PeppolBillingSpecification,
): UblTaxCategory => {
	if (taxAmounts.length === 0) {
		return resolveTaxCategoryFromTaxAmounts([], 0, specification);
	}
	const taxCents = taxAmounts.reduce((sum, ta) => sum + ta.amount, 0);
	const declared = declaredVatPercentage(taxAmounts);
	if (declared === null) {
		if (taxCents !== 0) {
			throw new UblBuildError(
				`${label}: Stripe returned ${formatCents(taxCents)} tax without its tax rate, so the VAT rate is unknown (retrieve the document with its tax rates expanded)`,
			);
		}
		return resolveTaxCategoryFromTaxAmounts(taxAmounts, 0, specification);
	}
	const category = resolveTaxCategoryFromTaxAmounts(
		taxAmounts,
		declared,
		specification,
	);
	const percent = category.percent ?? 0;
	if (percent > 0 && Math.abs((netCents * percent) / 100 - taxCents) > 1) {
		throw new UblBuildError(
			`${label}: Stripe charged ${formatCents(taxCents)} tax on ${formatCents(netCents)} under a ${percent}% tax rate, which is not ${percent}%`,
		);
	}
	return category;
};

/**
 * A negative line (a proration credit, "Unused time on …") keeps its net and
 * carries the sign on the quantity: EN 16931 forbids a negative item price
 * (BR-27), while the quantity and the line net may be negative.
 */
const signedQuantity = (quantity: number, netCents: number): number =>
	netCents < 0 ? -quantity : quantity;

/**
 * {@link buildInvoiceLines} with the tax Stripe charged on each line.
 *
 * When the invoice has no line items (e.g. an out-of-band invoice), falls back
 * to a single synthetic line driven by `invoice.total_excluding_tax` so the
 * document still has at least one line and reconciles with the header total.
 */
export const buildInvoiceLineEntries = (
	invoice: Stripe.Invoice,
	specification?: PeppolBillingSpecification,
): StripeUblLine[] => {
	const label = `Stripe invoice ${invoice.number ?? invoice.id}`;
	const stripeLines = invoice.lines?.data ?? [];

	if (stripeLines.length === 0) {
		// Use total_excluding_tax as the tax base — it reflects all discounts
		// (including any invoice-level coupon), whereas subtotal is only
		// post-line-discount.
		return [
			buildFallbackLine({
				label,
				description: normalizeString(invoice.description) ?? "Invoice",
				taxBaseCents: invoice.total_excluding_tax ?? invoice.subtotal,
				taxCents:
					invoice.total_excluding_tax != null
						? invoice.total - invoice.total_excluding_tax
						: 0,
				specification,
			}),
		];
	}

	return stripeLines.map((line, index) => {
		const quantity = Math.max(1, toNumber(line.quantity));
		// Stripe's `line.amount` is the GROSS amount — pre-discount, and including
		// the VAT under a tax-inclusive rate — and it sums to `invoice.subtotal`.
		// The taxable base is `line.amount - discount_amounts - inclusive tax`, and
		// Stripe computes the line's tax on that net base, so the line's net total
		// is that base: otherwise an inclusive 25% line carries its own VAT in its
		// net, and the net total won't reconcile with the header total.
		const discountCents = getInvoiceLineDiscountAmountCents(line);
		const grossCents = line.amount;
		const netCents =
			grossCents - discountCents - getInvoiceLineInclusiveTaxCents(line);
		const netTotal = centsToDecimal(netCents);
		const taxAmounts = getInvoiceLineTaxAmounts(line);
		const price = deriveUnitPrice(Math.abs(netTotal), quantity);

		return {
			line: {
				id: String(index + 1),
				description: normalizeString(line.description) ?? `Line ${index + 1}`,
				quantity: signedQuantity(quantity, netCents),
				unitCode: DEFAULT_UNIT_CODE,
				lineExtensionAmount: netTotal,
				unitPrice: price.unitPrice,
				baseQuantity: price.baseQuantity,
				// BT-134/BT-135. Kept per line, not folded into the document period:
				// a proration covers a different window than the rest of the invoice,
				// and that difference is the whole reason the line exists.
				invoicePeriod: toUblPeriod(line.period?.start, line.period?.end),
				taxCategory: resolveLineTaxCategory(
					`${label}, line ${index + 1}`,
					taxAmounts,
					netCents,
					specification,
				),
			},
			taxCents: taxAmounts.reduce((sum, ta) => sum + ta.amount, 0),
		};
	});
};

/**
 * Convert `Stripe.Invoice` line items into {@link UblLine}s.
 *
 * @throws {UblBuildError} for a line whose VAT rate Stripe's figures do not
 * establish (see the note at the top of this file).
 */
export const buildInvoiceLines = (
	invoice: Stripe.Invoice,
	specification?: PeppolBillingSpecification,
): UblLine[] =>
	buildInvoiceLineEntries(invoice, specification).map((entry) => entry.line);

/** {@link buildCreditNoteLines} with the tax Stripe charged on each line. */
export const buildCreditNoteLineEntries = (
	creditNote: Stripe.CreditNote,
	fallbackItemName: string,
	specification?: PeppolBillingSpecification,
): StripeUblLine[] => {
	const label = `Stripe credit note ${creditNote.number ?? creditNote.id}`;
	const stripeLines = creditNote.lines?.data ?? [];

	if (stripeLines.length === 0) {
		return [
			buildFallbackLine({
				label,
				description: normalizeString(creditNote.memo) ?? fallbackItemName,
				taxBaseCents: creditNote.total_excluding_tax ?? creditNote.subtotal,
				taxCents:
					creditNote.total_excluding_tax != null
						? creditNote.total - creditNote.total_excluding_tax
						: 0,
				specification,
			}),
		];
	}

	return stripeLines.map((line, index) => {
		const quantity = Math.max(1, toNumber(line.quantity));
		// Same base as an invoice line: gross, less discount, less inclusive tax.
		const grossCents = line.amount;
		const discountCents = line.discount_amount ?? 0;
		const netCents =
			grossCents - discountCents - getCreditNoteLineInclusiveTaxCents(line);
		const netTotal = centsToDecimal(netCents);
		const taxAmounts = getCreditNoteLineTaxAmounts(line);
		const price = deriveUnitPrice(Math.abs(netTotal), quantity);

		return {
			line: {
				id: String(index + 1),
				description: normalizeString(line.description) ?? `Line ${index + 1}`,
				quantity: signedQuantity(quantity, netCents),
				unitCode: DEFAULT_UNIT_CODE,
				lineExtensionAmount: netTotal,
				unitPrice: price.unitPrice,
				baseQuantity: price.baseQuantity,
				taxCategory: resolveLineTaxCategory(
					`${label}, line ${index + 1}`,
					taxAmounts,
					netCents,
					specification,
				),
			},
			taxCents: taxAmounts.reduce((sum, ta) => sum + ta.amount, 0),
		};
	});
};

/**
 * Convert `Stripe.CreditNote` line items into {@link UblLine}s.
 *
 * @throws {UblBuildError} as {@link buildInvoiceLines} does.
 */
export const buildCreditNoteLines = (
	creditNote: Stripe.CreditNote,
	fallbackItemName: string,
	specification?: PeppolBillingSpecification,
): UblLine[] =>
	buildCreditNoteLineEntries(creditNote, fallbackItemName, specification).map(
		(entry) => entry.line,
	);
