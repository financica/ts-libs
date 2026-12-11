import {
	centsToDecimal,
	type PeppolBillingSpecification,
	type UblAllowanceCharge,
} from "@financica/ubl/build";
import type Stripe from "stripe";
import { resolveLineTaxCategory } from "./lines";
import { toNumber } from "./utils";

/** The document-level charge for a Stripe shipping cost, with its tax in cents. */
export interface StripeUblShippingCharge {
	charge: UblAllowanceCharge;
	taxCents: number;
}

type StripeShippingCost = Stripe.Invoice.ShippingCost | Stripe.CreditNote.ShippingCost;

/**
 * A Stripe shipping cost as a document-level charge (BG-21).
 *
 * Shipping is part of a Stripe document's totals but is not one of its lines,
 * so it has to travel as its own element: left out, the lines fall short of
 * `total_excluding_tax` by the shipping amount. The net is `amount_total` less
 * `amount_tax`, which holds whether the shipping rate is tax-inclusive or not,
 * and the VAT category and rate come from the shipping taxes' own tax rates,
 * held to the tax charged exactly as a line's are.
 *
 * Returns `null` when the document has no shipping cost.
 *
 * @throws {UblBuildError} when the shipping tax rate does not account for the
 * shipping tax.
 */
export const buildShippingCharge = (
	label: string,
	shippingCost: StripeShippingCost | null | undefined,
	specification?: PeppolBillingSpecification,
): StripeUblShippingCharge | null => {
	if (!shippingCost) return null;
	const taxCents = toNumber(shippingCost.amount_tax);
	const netCents = toNumber(shippingCost.amount_total) - taxCents;
	if (netCents === 0 && taxCents === 0) return null;
	const taxAmounts = (shippingCost.taxes ?? []).map((tax) => ({
		amount: toNumber(tax.amount),
		taxability_reason: tax.taxability_reason ?? null,
		tax_rate_percentage:
			typeof tax.rate?.effective_percentage === "number"
				? tax.rate.effective_percentage
				: typeof tax.rate?.percentage === "number"
					? tax.rate.percentage
					: null,
	}));
	return {
		charge: {
			chargeIndicator: true,
			amount: centsToDecimal(netCents),
			reason: "Shipping",
			taxCategory: resolveLineTaxCategory(
				`${label}, shipping`,
				taxAmounts,
				netCents,
				specification,
			),
		},
		taxCents,
	};
};
