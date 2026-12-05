import type Stripe from "stripe";

/**
 * The `expand` paths a Stripe invoice must be retrieved with for
 * `buildUblInvoiceFromStripeInvoice` to classify VAT correctly.
 *
 * Both the legacy `tax_amounts.tax_rate` and the newer
 * `taxes.tax_rate_details.tax_rate` are expanded; the line builders try the
 * legacy field first and fall back to the newer one. Without these expands,
 * fully-discounted lines lose their VAT rate and the document-level reconcile
 * pushes the residual into the 0% bucket, which validating access points
 * reject. `customer` is expanded for the customer-party builder.
 */
export const STRIPE_INVOICE_UBL_EXPAND: readonly string[] = [
	"customer",
	"lines.data.tax_amounts.tax_rate",
	"lines.data.taxes.tax_rate_details.tax_rate",
];

/**
 * Retrieve a Stripe invoice with {@link STRIPE_INVOICE_UBL_EXPAND}, ready to
 * hand to `buildUblInvoiceFromStripeInvoice`.
 */
export const retrieveStripeInvoiceForUbl = (
	stripe: Stripe,
	invoiceId: string,
): Promise<Stripe.Invoice> =>
	stripe.invoices.retrieve(invoiceId, {
		expand: [...STRIPE_INVOICE_UBL_EXPAND],
	});

/**
 * The `expand` paths a Stripe credit note must be retrieved with for
 * `buildUblCreditNoteFromStripeCreditNote`: its lines' tax rates (without
 * them a line's VAT percentage is unknown), and the credited invoice with its
 * customer, which carry the buyer party and the BT-25 reference. The
 * invoice's own lines are never read, so one call suffices; Stripe's
 * four-level expand limit would not reach their tax rates anyway.
 */
export const STRIPE_CREDIT_NOTE_UBL_EXPAND: readonly string[] = [
	"invoice.customer",
	"lines.data.taxes.tax_rate_details.tax_rate",
];

/**
 * Retrieve a Stripe credit note with {@link STRIPE_CREDIT_NOTE_UBL_EXPAND},
 * with the credited invoice beside it, ready to hand to
 * `buildUblCreditNoteFromStripeCreditNote`.
 */
export const retrieveStripeCreditNoteForUbl = async (
	stripe: Stripe,
	creditNoteId: string,
): Promise<{ creditNote: Stripe.CreditNote; invoice: Stripe.Invoice }> => {
	const creditNote = await stripe.creditNotes.retrieve(creditNoteId, {
		expand: [...STRIPE_CREDIT_NOTE_UBL_EXPAND],
	});
	if (typeof creditNote.invoice === "string") {
		throw new Error(`Stripe did not expand the invoice of ${creditNoteId}`);
	}
	return { creditNote, invoice: creditNote.invoice };
};
