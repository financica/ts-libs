import type Stripe from "stripe";

/**
 * The `expand` paths a Stripe invoice must be retrieved with for
 * `buildUblInvoiceFromStripeInvoice` to classify VAT correctly.
 *
 * Both the legacy `tax_amounts.tax_rate` and the newer
 * `taxes.tax_rate_details.tax_rate` are expanded; the line builders try the
 * legacy field first and fall back to the newer one. Without these expands a
 * taxed line has no VAT rate and the builders refuse it. `customer` is
 * expanded for the customer-party builder.
 */
export const STRIPE_INVOICE_UBL_EXPAND: readonly string[] = [
	"customer",
	"lines.data.tax_amounts.tax_rate",
	"lines.data.taxes.tax_rate_details.tax_rate",
];

/**
 * Stripe returns a document with its first ten lines and the rest by
 * pagination. Append every further page to `lines.data`, so the document is
 * whole before it is built: the builders refuse one that still `has_more`.
 */
const retrieveRemainingLines = async <T extends { id: string }>(
	lines: { data: T[]; has_more: boolean } | null | undefined,
	nextPage: (startingAfter: string) => Promise<{ data: T[]; has_more: boolean }>,
): Promise<void> => {
	while (lines?.has_more) {
		const last = lines.data.at(-1);
		if (!last) throw new Error("Stripe reported more lines after an empty page");
		const page = await nextPage(last.id);
		lines.data.push(...page.data);
		lines.has_more = page.has_more && page.data.length > 0;
	}
};

/**
 * Retrieve a Stripe invoice with {@link STRIPE_INVOICE_UBL_EXPAND} and all of
 * its lines, ready to hand to `buildUblInvoiceFromStripeInvoice`.
 */
export const retrieveStripeInvoiceForUbl = async (
	stripe: Stripe,
	invoiceId: string,
): Promise<Stripe.Invoice> => {
	const invoice = await stripe.invoices.retrieve(invoiceId, {
		expand: [...STRIPE_INVOICE_UBL_EXPAND],
	});
	await retrieveRemainingLines(invoice.lines, (startingAfter) =>
		stripe.invoices.listLineItems(invoiceId, {
			limit: 100,
			starting_after: startingAfter,
			expand: [
				"data.tax_amounts.tax_rate",
				"data.taxes.tax_rate_details.tax_rate",
			],
		}),
	);
	return invoice;
};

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
 * Retrieve a Stripe credit note with {@link STRIPE_CREDIT_NOTE_UBL_EXPAND}
 * and all of its lines, with the credited invoice beside it, ready to hand to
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
	await retrieveRemainingLines(creditNote.lines, (startingAfter) =>
		stripe.creditNotes.listLineItems(creditNoteId, {
			limit: 100,
			starting_after: startingAfter,
			expand: ["data.taxes.tax_rate_details.tax_rate"],
		}),
	);
	return { creditNote, invoice: creditNote.invoice };
};
