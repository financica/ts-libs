import {
	parseUblInvoice,
	type UblAddress,
	UblParseError,
	type UblInvoice as UblInvoiceData,
	type UblLine,
	type UblParty,
	type UblPaymentMeans,
	type UblTaxSubtotal,
} from "@financica/ubl";
import { Fragment, useMemo } from "react";
import {
	finite,
	formatDate,
	formatIban,
	formatMoney,
	formatPercent,
	formatQuantity,
	isFiniteNumber,
} from "./format";

export type UblInvoiceProps = {
	/** Locale for currency and quantity formatting. Defaults to `en-US`. */
	locale?: string;
	/** Extra class names appended to the `.ubl-invoice` root. */
	className?: string;
	/**
	 * Rendered when `xml` is provided but is malformed, not a UBL invoice, or
	 * lacks a mandatory element (`parseUblInvoice` returns `null` or throws
	 * `UblParseError`). Defaults to `null`.
	 */
	fallback?: React.ReactNode;
} & (
	| {
			/** Raw UBL / Peppol invoice XML. Parsed internally. */
			xml: string;
			invoice?: never;
	  }
	| {
			/** Pre-parsed UBL invoice, e.g. from `parseUblInvoice`. */
			invoice: UblInvoiceData;
			xml?: never;
	  }
);

const TAX_CATEGORY_LABELS: Record<string, string> = {
	S: "VAT",
	Z: "Zero rated",
	E: "Exempt",
	AE: "Reverse charge",
	K: "Intra-community",
	G: "Export",
	O: "Outside scope",
	L: "IGIC",
	M: "IPSI",
};

// UN/ECE rec 20 codes that mean "a count of things": the number says it all.
const COUNT_UNITS = new Set(["C62", "EA", "H87"]);

const addressLines = (address: UblAddress | undefined): string[] => {
	if (!address) return [];
	const locality = [address.postalZone, address.city, address.countrySubentity]
		.filter((part): part is string => !!part && part.trim().length > 0)
		.join(" ");
	return [
		address.street,
		address.additionalStreet,
		locality,
		address.countryCode,
	].filter((line): line is string => !!line && line.trim().length > 0);
};

const schemed = (
	id: { value: string; scheme?: string | undefined } | undefined,
): string | null => (id ? (id.scheme ? `${id.scheme}:${id.value}` : id.value) : null);

const Field: React.FC<{ label: string; value: React.ReactNode }> = ({
	label,
	value,
}) =>
	value ? (
		<div className="ubl-field">
			<dt>{label}</dt>
			<dd>{value}</dd>
		</div>
	) : null;

const Party: React.FC<{ heading: string; party: UblParty }> = ({ heading, party }) => {
	const displayName = party.name ?? party.registrationName ?? "Unknown";
	const lines = addressLines(party.address);
	const registration =
		party.registrationName !== undefined && party.registrationName !== displayName
			? party.registrationName
			: null;

	return (
		<div className="ubl-party">
			<h2 className="ubl-label">{heading}</h2>
			<p className="ubl-party-name">{displayName}</p>
			{lines.length > 0 ? (
				<p className="ubl-party-address">
					{lines.map((line, index) => (
						<Fragment key={index}>
							{index > 0 ? <br /> : null}
							{line}
						</Fragment>
					))}
				</p>
			) : (
				<p className="ubl-party-address ubl-muted">No address stated.</p>
			)}
			<dl className="ubl-fields">
				<Field label="VAT ID" value={party.vatId} />
				<Field label="Company ID" value={schemed(party.companyId)} />
				<Field label="Peppol ID" value={schemed(party.endpoint)} />
				<Field label="Legal name" value={registration} />
				<Field label="Legal form" value={party.companyLegalForm} />
				<Field label="Contact" value={party.contact?.name} />
				<Field label="Email" value={party.contact?.email} />
				<Field label="Phone" value={party.contact?.phone} />
			</dl>
		</div>
	);
};

const LineRow: React.FC<{
	line: UblLine;
	currency: string;
	locale: string;
	showDiscount: boolean;
}> = ({ line, currency, locale, showDiscount }) => {
	const money = (value: number) => formatMoney(currency, value, locale);
	const name = line.itemName ?? line.description ?? "Line item";
	const detail =
		line.description !== undefined && line.description !== name
			? line.description
			: null;
	const taxPercent = line.taxCategory?.percent;
	const baseQuantity = line.baseQuantity;
	const unit =
		line.unitCode && !COUNT_UNITS.has(line.unitCode) ? line.unitCode : null;
	return (
		<tr>
			<td className="ubl-line-item">
				<span className="ubl-line-name">{name}</span>
				{detail ? <span className="ubl-line-detail">{detail}</span> : null}
			</td>
			<td className="ubl-num" data-label="Qty">
				{formatQuantity(finite(line.quantity), locale)}
				{unit ? <span className="ubl-unit"> {unit}</span> : null}
			</td>
			<td className="ubl-num" data-label="Price">
				{money(finite(line.unitPrice))}
				{isFiniteNumber(baseQuantity) && baseQuantity > 1 ? (
					<span className="ubl-unit"> per {baseQuantity}</span>
				) : null}
			</td>
			<td className="ubl-num" data-label="VAT">
				{isFiniteNumber(taxPercent) ? formatPercent(taxPercent) : null}
				{isFiniteNumber(line.taxAmount) ? (
					<span className="ubl-sub">{money(line.taxAmount)}</span>
				) : null}
			</td>
			{showDiscount ? (
				<td className="ubl-num" data-label="Discount">
					{isFiniteNumber(line.discountAmount) && line.discountAmount !== 0
						? `−${money(line.discountAmount)}`
						: null}
				</td>
			) : null}
			<td className="ubl-num ubl-line-amount">
				{money(finite(line.lineExtensionAmount))}
			</td>
		</tr>
	);
};

const TaxRow: React.FC<{
	subtotal: UblTaxSubtotal;
	currency: string;
	locale: string;
}> = ({ subtotal, currency, locale }) => {
	const category = subtotal.category;
	const name =
		(category?.id ? TAX_CATEGORY_LABELS[category.id] : null) ||
		category?.id ||
		"VAT";
	const label = isFiniteNumber(category?.percent)
		? `${name} ${formatPercent(category.percent)}`
		: name;
	return (
		<div className="ubl-totals-row">
			<span className="ubl-tax-label">
				{label}
				<span className="ubl-sub">
					on {formatMoney(currency, finite(subtotal.taxableAmount), locale)}
				</span>
				{category?.exemptionReason ? (
					<span className="ubl-sub ubl-exemption-note">
						{category.exemptionReason}
					</span>
				) : null}
			</span>
			<span>{formatMoney(currency, finite(subtotal.taxAmount), locale)}</span>
		</div>
	);
};

const PaymentSection: React.FC<{ paymentMeans: UblPaymentMeans[] }> = ({
	paymentMeans,
}) => {
	const meaningful = paymentMeans.filter(
		(means) => means.iban || means.bic || means.accountName || means.paymentId,
	);
	if (meaningful.length === 0) return null;
	return (
		<section className="ubl-payment">
			<h2 className="ubl-label">Payment</h2>
			{meaningful.map((means, index) => (
				<dl className="ubl-fields" key={index}>
					<Field label="Account" value={means.accountName} />
					<Field
						label="IBAN"
						value={
							means.iban ? <code>{formatIban(means.iban)}</code> : null
						}
					/>
					<Field
						label="BIC"
						value={means.bic ? <code>{means.bic}</code> : null}
					/>
					<Field
						label="Reference"
						value={means.paymentId ? <code>{means.paymentId}</code> : null}
					/>
				</dl>
			))}
		</section>
	);
};

/**
 * Render a UBL / Peppol BIS Billing 3.0 invoice as a human-readable document.
 * Pass raw `xml` (parsed internally) or a pre-parsed `invoice` object. All text
 * is React-escaped; the markup is scoped under the `.ubl-invoice` class (import
 * the package stylesheet to style it).
 */
export const UblInvoice: React.FC<UblInvoiceProps> = (props) => {
	const { locale = "en-US", className } = props;
	const xml = "xml" in props ? props.xml : undefined;
	const provided = "invoice" in props ? props.invoice : undefined;
	const invoice = useMemo(() => {
		if (xml === undefined) return provided ?? null;
		try {
			return parseUblInvoice(xml);
		} catch (error) {
			if (error instanceof UblParseError) return null;
			throw error;
		}
	}, [xml, provided]);

	if (!invoice) return <>{props.fallback ?? null}</>;

	const currency = invoice.currency;
	const money = (value: number) => formatMoney(currency, value, locale);
	const isCreditNote = invoice.documentType === "CreditNote";

	const total = finite(invoice.monetaryTotal.taxInclusiveAmount);
	const subtotal = finite(invoice.monetaryTotal.lineExtensionAmount);
	const chargeTotal = invoice.monetaryTotal.chargeTotalAmount ?? 0;
	const allowanceTotal = invoice.monetaryTotal.allowanceTotalAmount ?? 0;
	const prepaid = invoice.monetaryTotal.prepaidAmount ?? 0;
	const rounding = invoice.monetaryTotal.payableRoundingAmount ?? 0;
	const payable = invoice.monetaryTotal.payableAmount ?? total;
	// BT-110 as the document states it; summed from the breakdown only when absent.
	const taxTotal =
		invoice.taxTotal.taxAmount ??
		invoice.taxTotal.subtotals.reduce(
			(sum, entry) => sum + finite(entry.taxAmount),
			0,
		);
	const showPayable = Math.abs(payable - total) > 0.005;
	const hasTaxBreakdown = invoice.taxTotal.subtotals.length > 0;
	const showDiscount = invoice.lines.some(
		(line) => isFiniteNumber(line.discountAmount) && line.discountAmount !== 0,
	);
	const columnCount = showDiscount ? 6 : 5;

	const paymentMeansList =
		invoice.paymentMeansList ??
		(invoice.paymentMeans ? [invoice.paymentMeans] : []);
	const billingReference = invoice.billingReference;
	const period = invoice.invoicePeriod;
	const periodLabel =
		period?.startDate || period?.endDate
			? `${formatDate(period?.startDate)} – ${formatDate(period?.endDate)}`
			: null;

	return (
		<article className={className ? `ubl-invoice ${className}` : "ubl-invoice"}>
			<header className="ubl-header">
				<div className="ubl-title">
					<p className="ubl-doc-type">
						{isCreditNote ? "Credit note" : "Invoice"}
					</p>
					<h1>{invoice.id}</h1>
				</div>
				<div className="ubl-headline">
					<p className="ubl-label">{showPayable ? "Amount due" : "Total"}</p>
					<p className="ubl-headline-amount">
						{money(showPayable ? payable : total)}
					</p>
				</div>
			</header>

			<dl className="ubl-facts">
				<Field label="Issued" value={formatDate(invoice.issueDate)} />
				<Field
					label="Due"
					value={invoice.dueDate ? formatDate(invoice.dueDate) : null}
				/>
				<Field label="Period" value={periodLabel} />
				<Field label="Buyer reference" value={invoice.buyerReference} />
				<Field label="Order reference" value={invoice.orderReference} />
				{invoice.paymentTermsNote ? (
					<div className="ubl-field ubl-field-wide">
						<dt>Payment terms</dt>
						<dd>{invoice.paymentTermsNote}</dd>
					</div>
				) : null}
			</dl>

			{isCreditNote && billingReference?.invoiceId ? (
				<p className="ubl-reference">
					Credits invoice <strong>{billingReference.invoiceId}</strong>
					{billingReference.invoiceIssueDate
						? `, issued ${formatDate(billingReference.invoiceIssueDate)}`
						: ""}
					.
				</p>
			) : null}

			<section className="ubl-parties">
				<Party heading="From" party={invoice.seller} />
				<Party heading="To" party={invoice.buyer} />
			</section>

			<section className="ubl-lines">
				<table>
					<thead>
						<tr>
							<th>Item</th>
							<th className="ubl-num">Qty</th>
							<th className="ubl-num">Price</th>
							<th className="ubl-num">VAT</th>
							{showDiscount ? (
								<th className="ubl-num">Discount</th>
							) : null}
							<th className="ubl-num">Amount</th>
						</tr>
					</thead>
					<tbody>
						{invoice.lines.length > 0 ? (
							invoice.lines.map((line) => (
								<LineRow
									key={line.id}
									line={line}
									currency={currency}
									locale={locale}
									showDiscount={showDiscount}
								/>
							))
						) : (
							<tr>
								<td className="ubl-empty" colSpan={columnCount}>
									No line items.
								</td>
							</tr>
						)}
					</tbody>
				</table>
			</section>

			<div className="ubl-summary">
				<section className="ubl-totals">
					<div className="ubl-totals-row">
						<span>Subtotal</span>
						<span>{money(subtotal)}</span>
					</div>
					{chargeTotal > 0 ? (
						<div className="ubl-totals-row">
							<span>Charges</span>
							<span>{money(chargeTotal)}</span>
						</div>
					) : null}
					{allowanceTotal > 0 ? (
						<div className="ubl-totals-row">
							<span>Discount</span>
							<span>−{money(allowanceTotal)}</span>
						</div>
					) : null}
					{hasTaxBreakdown ? (
						invoice.taxTotal.subtotals.map((entry, index) => (
							<TaxRow
								key={index}
								subtotal={entry}
								currency={currency}
								locale={locale}
							/>
						))
					) : (
						<div className="ubl-totals-row">
							<span>VAT</span>
							<span>{money(taxTotal)}</span>
						</div>
					)}
					<div className="ubl-totals-row ubl-grand">
						<span>Total</span>
						<span>{money(total)}</span>
					</div>
					{rounding !== 0 ? (
						<div className="ubl-totals-row">
							<span>Rounding</span>
							<span>{money(rounding)}</span>
						</div>
					) : null}
					{prepaid > 0 ? (
						<div className="ubl-totals-row">
							<span>Amount paid</span>
							<span>−{money(prepaid)}</span>
						</div>
					) : null}
					{showPayable ? (
						<div className="ubl-totals-row ubl-grand">
							<span>Amount due</span>
							<span>{money(payable)}</span>
						</div>
					) : null}
				</section>

				<div className="ubl-aside">
					<PaymentSection paymentMeans={paymentMeansList} />
					{invoice.note ? (
						<section className="ubl-note">
							<h2 className="ubl-label">Note</h2>
							<p>{invoice.note}</p>
						</section>
					) : null}
				</div>
			</div>
		</article>
	);
};
