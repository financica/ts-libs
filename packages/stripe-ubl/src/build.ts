import {
	buildSupplierParty,
	buildTaxTotals,
	centsToDecimal,
	coerceLinesForSupplierVatStatus,
	type PeppolBillingSpecification,
	resolveCompanyIdScheme,
	serializeUblInvoice,
	specificationHeader,
	UblBuildError,
	type UblAttachment,
	type UblInvoice,
	type UblEndpoint,
	type UblLine,
	type UblParty,
	type UblSupplier,
} from "@financica/ubl/build";
import type Stripe from "stripe";
import {
	buildCreditNoteLineEntries,
	buildInvoiceLineEntries,
	type StripeUblLine,
} from "./lines";
import { buildCustomerPartyFromStripeInvoice } from "./party";
import {
	resolveCreditNoteSettledCents,
	resolveInvoiceSettledCents,
	resolvePrepaidAmount,
} from "./settlement";
import { isoDateFromUnixSeconds, resolveInvoicePeriod } from "./period";
import { buildShippingCharge, type StripeUblShippingCharge } from "./shipping";
import { normalizeString, toNumber } from "./utils";
import { assertAllLinesRetrieved, assertTotalsMatchStripe } from "./verify";

const validateCurrency = (currency: string): string => {
	const upper = currency.toUpperCase();
	if (!upper || !/^[A-Z]{3}$/.test(upper)) {
		throw new Error(`Invalid currency code: ${String(currency)}`);
	}
	return upper;
};

/**
 * The document number Stripe assigns at finalization (BT-1). A draft has
 * none, and the Stripe id is not one: a document without it cannot be built.
 */
const requireDocumentNumber = (document: {
	id: string;
	number: string | null;
}): string => {
	const number = normalizeString(document.number);
	if (!number) {
		throw new UblBuildError(
			`Stripe ${document.id} has no number: finalize it on Stripe before building its UBL`,
		);
	}
	return number;
};

/**
 * Build the lines' VAT breakdown and monetary totals, folding in BT-113 when
 * the document is partly or fully settled, and hold the result against
 * Stripe's own totals.
 *
 * The VAT of each category is the tax Stripe charged on its lines, not
 * `taxable × rate`: Stripe taxes line by line, and on a tax-inclusive price
 * works back from the gross, so the two differ by a cent often enough (69.00
 * inclusive is 57.02 + 11.98, where 21% of 57.02 is 11.97).
 *
 * The prepaid figure is fed back through `buildTaxTotals` rather than having
 * `payableAmount` adjusted here, so BR-CO-16
 * (BT-115 = BT-112 − BT-113 + BT-114) stays owned by one place. That needs
 * BT-112 up front to resolve the fully-settled case, hence the two passes; both
 * are pure.
 *
 * @throws {UblBuildError} when the totals are not Stripe's to the cent.
 */
const buildVerifiedTotals = (params: {
	label: string;
	specification: PeppolBillingSpecification | undefined;
	lines: UblLine[];
	entries: StripeUblLine[];
	shipping: StripeUblShippingCharge | null;
	settledCents: number;
	totalCents: number;
	totalExcludingTaxCents: number | null | undefined;
}) => {
	const { label, lines, entries, shipping, settledCents, totalCents } = params;
	const charged = {
		lineTaxAmounts: entries.map((entry) => centsToDecimal(entry.taxCents)),
		...(shipping
			? {
					allowanceCharges: [shipping.charge],
					allowanceChargeTaxAmounts: [centsToDecimal(shipping.taxCents)],
				}
			: {}),
	};
	const unsettled = buildTaxTotals(lines, charged);
	const prepaidAmount = resolvePrepaidAmount({
		settledCents,
		grossCents: totalCents,
		taxInclusiveAmount: unsettled.monetaryTotal.taxInclusiveAmount ?? 0,
	});
	const totals =
		prepaidAmount === undefined
			? unsettled
			: buildTaxTotals(lines, { ...charged, prepaidAmount });
	assertTotalsMatchStripe({
		label,
		taxTotal: totals.taxTotal,
		monetaryTotal: totals.monetaryTotal,
		totalCents,
		totalExcludingTaxCents: params.totalExcludingTaxCents,
		taxName: params.specification === "pint-aunz" ? "GST" : "VAT",
	});
	return totals;
};

/**
 * The document's shipping charge. When the supplier charges no VAT,
 * `coerceLinesForSupplierVatStatus` moved every line to one exempt category
 * and the charge joins them there. It takes the category and rate without the
 * exemption reason: the reason is stated once, in the VAT breakdown, which
 * reads it off the lines (UBL-CR-481 flags it on a charge).
 */
const resolveShippingCharge = (
	label: string,
	shippingCost: Parameters<typeof buildShippingCharge>[1],
	supplier: UblSupplier,
	lines: UblLine[],
	specification: PeppolBillingSpecification | undefined,
): StripeUblShippingCharge | null => {
	const shipping = buildShippingCharge(label, shippingCost, specification);
	if (!shipping) return null;
	const category =
		supplier.vatStatus === "subject"
			? shipping.charge.taxCategory
			: lines[0]?.taxCategory;
	return {
		...shipping,
		charge: {
			...shipping.charge,
			taxCategory: { id: category?.id, percent: category?.percent },
		},
	};
};

/**
 * The header and buyer of a document written to `specification`. BIS Billing
 * 3.0 is the serializer's default and needs neither.
 *
 * An Australian or New Zealand business is addressed on Peppol by its
 * registry number, the ABN (`0151`) or the NZBN (`0088`), and PINT A-NZ
 * requires that number as the buyer's legal entity identifier too
 * (aligned-ibr-004/005-aunz). The endpoint (BT-49) and the legal entity
 * (BT-47) are then the same number, so whichever of the two the buyer has
 * supplies the other: the same number, not a second guess.
 */
const forSpecification = (
	specification: PeppolBillingSpecification | undefined,
	buyer: UblParty,
): { header: Partial<UblInvoice>; buyer: UblParty } => {
	if (specification !== "pint-aunz") return { header: {}, buyer };
	const registryScheme = (value: string | undefined) =>
		value
			? resolveCompanyIdScheme({
					countryCode: buyer.address?.countryCode ?? null,
					companyNumber: value,
				})
			: undefined;
	const { endpoint, companyId } = buyer;
	const endpointIsRegistry =
		endpoint !== undefined && registryScheme(endpoint.value) === endpoint.scheme;
	const companyIdIsRegistry =
		companyId?.scheme !== undefined &&
		registryScheme(companyId.value) === companyId.scheme;
	return {
		header: specificationHeader(specification),
		buyer: {
			...buyer,
			...(companyId === undefined && endpoint && endpointIsRegistry
				? { companyId: { value: endpoint.value, scheme: endpoint.scheme } }
				: {}),
			...(endpoint === undefined && companyId?.scheme && companyIdIsRegistry
				? { endpoint: { scheme: companyId.scheme, value: companyId.value } }
				: {}),
		},
	};
};

export interface BuildUblInvoiceParams {
	/** Fully-retrieved Stripe invoice. See the README for the recommended `expand`. */
	invoice: Stripe.Invoice;
	/** Caller-resolved supplier data. */
	supplier: UblSupplier;
	/** Optional embedded attachment (e.g. the rendered PDF). */
	attachment?: UblAttachment;
	/**
	 * Buyer reference (BT-10). Defaults to the document number, since Peppol
	 * requires a buyer or order reference (PEPPOL-EN16931-R003).
	 */
	buyerReference?: string | null;
	/**
	 * Override the customer Peppol `EndpointID` (BT-49). Set this to the
	 * identifier a caller resolved as registered on the network (e.g. after a
	 * participant lookup), so the routed document matches what was confirmed
	 * reachable. When omitted, the endpoint is derived from the invoice.
	 */
	customerEndpoint?: UblEndpoint | null;
	/**
	 * The billing specification to write: Peppol BIS Billing 3.0 (the
	 * default) or PINT A-NZ, for Australia and New Zealand. Pick the one the
	 * receiver accepts.
	 */
	specification?: PeppolBillingSpecification;
}

/**
 * Build a Peppol BIS Billing 3.0 (or PINT A-NZ) invoice {@link UblInvoice}
 * from a `Stripe.Invoice`.
 *
 * Every amount and rate is Stripe's own. The finished totals are held against
 * `invoice.total` and `invoice.total_excluding_tax`, and nothing is adjusted
 * to make them agree.
 *
 * @throws {UblBuildError} for a draft (no number), a document whose lines were
 * not all retrieved, a line whose VAT rate Stripe's figures do not establish,
 * totals that are not Stripe's to the cent, and under PINT A-NZ a tax
 * treatment A-NZ has no category for.
 */
export const buildUblInvoiceDocument = (params: BuildUblInvoiceParams): UblInvoice => {
	const { invoice, supplier, attachment, specification } = params;

	// Use finalized_at (when the invoice was issued) rather than created (when
	// the draft was first set up).
	const invoiceDateTimestamp =
		invoice.status_transitions?.finalized_at ?? invoice.created ?? null;
	const issueDate =
		isoDateFromUnixSeconds(invoiceDateTimestamp) ??
		new Date().toISOString().slice(0, 10);

	const { header, buyer } = forSpecification(
		specification,
		buildCustomerPartyFromStripeInvoice(invoice, params.customerEndpoint),
	);

	const id = requireDocumentNumber(invoice);
	const label = `Stripe invoice ${id}`;
	assertAllLinesRetrieved(label, invoice.lines);
	const entries = buildInvoiceLineEntries(invoice, specification);
	const lines = coerceLinesForSupplierVatStatus(
		entries.map((entry) => entry.line),
		supplier.vatStatus,
		supplier.countryCode,
		specification,
	);
	const shipping = resolveShippingCharge(
		label,
		invoice.shipping_cost,
		supplier,
		lines,
		specification,
	);
	const { taxTotal, monetaryTotal } = buildVerifiedTotals({
		label,
		specification,
		lines,
		entries,
		shipping,
		settledCents: resolveInvoiceSettledCents(invoice),
		totalCents: toNumber(invoice.total),
		totalExcludingTaxCents: invoice.total_excluding_tax,
	});

	return {
		documentType: "Invoice",
		...header,
		id,
		issueDate,
		// BT-9. Peppol BR-CO-25 requires a payment due date (or payment terms)
		// whenever a positive amount is payable. Stripe `charge_automatically`
		// invoices carry no `due_date`, so fall back to the issue date (due on
		// receipt) to keep such an invoice schematron-valid. A fully-settled
		// invoice reports a payable amount of 0, so BR-CO-25 does not apply and
		// no due date is invented — it would put a date on the wire for an
		// invoice that is not due.
		dueDate:
			isoDateFromUnixSeconds(invoice.due_date) ??
			((monetaryTotal.payableAmount ?? 0) > 0 ? issueDate : undefined),
		// The memo is the sender's words to the buyer (BT-22). The footer is
		// free boilerplate on Stripe; we treat it as the payment terms (BT-20),
		// which is what a seller writing a UBL-bound invoice puts there.
		note: normalizeString(invoice.description) ?? undefined,
		paymentTermsNote: normalizeString(invoice.footer) ?? undefined,
		currency: validateCurrency(invoice.currency),
		buyerReference: normalizeString(params.buyerReference) ?? id,
		// BT-73/BT-74. A subscription invoice that does not say what it bills
		// for forces the receiver to infer it from the issue date, which is
		// exactly what goes wrong across a year end.
		invoicePeriod: resolveInvoicePeriod(invoice),
		seller: buildSupplierParty(supplier),
		buyer,
		lines,
		...(shipping ? { allowanceCharges: [shipping.charge] } : {}),
		taxTotal,
		monetaryTotal,
		attachments: attachment ? [attachment] : [],
	};
};

/** Build a BIS Billing 3.0 (or PINT A-NZ) invoice as a UBL XML string from a `Stripe.Invoice`. */
export const buildUblInvoiceFromStripeInvoice = (
	params: BuildUblInvoiceParams,
): string => serializeUblInvoice(buildUblInvoiceDocument(params));

export interface BuildUblCreditNoteParams {
	/** Fully-retrieved Stripe credit note. */
	creditNote: Stripe.CreditNote;
	/** The original invoice — used to resolve the customer party and BT-25 reference. */
	invoice: Stripe.Invoice;
	supplier: UblSupplier;
	attachment?: UblAttachment;
	/** See {@link BuildUblInvoiceParams.buyerReference}. */
	buyerReference?: string | null;
	/** See {@link BuildUblInvoiceParams.customerEndpoint}. */
	customerEndpoint?: UblEndpoint | null;
	/** See {@link BuildUblInvoiceParams.specification}. */
	specification?: PeppolBillingSpecification;
}

// BT-21+BT-22 in one cbc:Note: `#ACD#<text>` per the EN 16931 UBL binding.
const creditNoteReasonNote = (
	creditNote: Pick<Stripe.CreditNote, "reason">,
): string | null => {
	const reason = normalizeString(creditNote.reason);
	return reason ? `#ACD#${reason.replace(/_/g, " ")}` : null;
};

/**
 * Build a Peppol BIS Billing 3.0 (or PINT A-NZ) credit note
 * {@link UblInvoice} from a `Stripe.CreditNote` and its parent
 * `Stripe.Invoice`.
 *
 * The customer is resolved from the original invoice (Stripe credit notes don't
 * carry an independent customer address), and the original invoice number is
 * referenced via `cac:BillingReference` (BT-25).
 */
export const buildUblCreditNoteDocument = (
	params: BuildUblCreditNoteParams,
): UblInvoice => {
	const { creditNote, invoice, supplier, attachment, specification } = params;

	const issueDate =
		isoDateFromUnixSeconds(creditNote.effective_at) ??
		new Date(creditNote.created * 1000).toISOString().slice(0, 10);

	const { header, buyer } = forSpecification(
		specification,
		buildCustomerPartyFromStripeInvoice(invoice, params.customerEndpoint),
	);

	const id = requireDocumentNumber(creditNote);
	const label = `Stripe credit note ${id}`;
	assertAllLinesRetrieved(label, creditNote.lines);
	const entries = buildCreditNoteLineEntries(
		creditNote,
		normalizeString(invoice.description) ?? "Credit note",
		specification,
	);
	const lines = coerceLinesForSupplierVatStatus(
		entries.map((entry) => entry.line),
		supplier.vatStatus,
		supplier.countryCode,
		specification,
	);
	const shipping = resolveShippingCharge(
		label,
		creditNote.shipping_cost,
		supplier,
		lines,
		specification,
	);
	const { taxTotal, monetaryTotal } = buildVerifiedTotals({
		label,
		specification,
		lines,
		entries,
		shipping,
		settledCents: resolveCreditNoteSettledCents(creditNote),
		totalCents: toNumber(creditNote.total),
		totalExcludingTaxCents: creditNote.total_excluding_tax,
	});

	return {
		documentType: "CreditNote",
		...header,
		id,
		issueDate,
		// The memo is the sender's own words. Without one, a Stripe credit
		// reason travels as a BT-21 coded note (UNTDID 4451 `ACD` = Reason),
		// the EN 16931 way of marking a note as the credit's reason.
		note:
			normalizeString(creditNote.memo) ??
			creditNoteReasonNote(creditNote) ??
			normalizeString(invoice.description) ??
			"Credit note",
		currency: validateCurrency(creditNote.currency),
		buyerReference: normalizeString(params.buyerReference) ?? id,
		billingReference: { invoiceId: requireDocumentNumber(invoice) },
		seller: buildSupplierParty(supplier),
		buyer,
		lines,
		...(shipping ? { allowanceCharges: [shipping.charge] } : {}),
		taxTotal,
		monetaryTotal,
		attachments: attachment ? [attachment] : [],
	};
};

/** Build a BIS Billing 3.0 (or PINT A-NZ) credit note as a UBL XML string. */
export const buildUblCreditNoteFromStripeCreditNote = (
	params: BuildUblCreditNoteParams,
): string => serializeUblInvoice(buildUblCreditNoteDocument(params));
