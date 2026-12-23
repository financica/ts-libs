/**
 * Deterministic parser for the receipt Stripe shows for a payment with no
 * invoice behind it (`pay.stripe.com/receipts/payment/<token>` and its
 * dashboard forms). The page is Stripe's email layout, flattened to one
 * labelled block per line:
 *
 *   Receipt from <merchant>
 *   Receipt #<number>
 *   Amount paid / <amount>
 *   Date paid / <Month D, YYYY at hh:mm:ss AM GMT>
 *   Payment method / <card>
 *   Summary
 *   <description> / <amount>      (one pair per item)
 *   Amount paid / <amount>
 *
 * Anything else (a tax, discount or subtotal row, another language, a bare `$`
 * that could be any dollar, items that do not add up to the amount paid) is a
 * layout this parser does not know, and it returns null rather than guess.
 */

import { roundToFourDecimals } from "./internal.js";
import { parseReceiptAmount, receiptTextLines } from "./receipt-page.js";

export type StripePaymentReceipt = {
	merchantName: string;
	/** The address the footer's "contact us at" names, when it does. */
	merchantEmail: string | null;
	receiptNumber: string;
	/** ISO date (YYYY-MM-DD), as Stripe prints it (GMT). */
	paidOn: string;
	/** ISO 4217 code, read off the amount cells. */
	currency: string;
	/** Major units, like every amount this package reads off a page. */
	amountPaid: number;
	/** Every summary row; their amounts add up to `amountPaid`. */
	items: { description: string; amount: number }[];
};

const MONTHS = [
	"January",
	"February",
	"March",
	"April",
	"May",
	"June",
	"July",
	"August",
	"September",
	"October",
	"November",
	"December",
];

// Symbols that name one currency. A bare `$` does not.
const CURRENCY_SYMBOLS: Record<string, string> = {
	"€": "EUR",
	"£": "GBP",
	US$: "USD",
	CA$: "CAD",
	A$: "AUD",
	NZ$: "NZD",
	HK$: "HKD",
	"¥": "JPY",
	"₹": "INR",
};

/** The currency an amount cell is printed in, or null when it is ambiguous. */
const amountCurrency = (raw: string): string | null => {
	const marker = raw.replace(/[\d.,\s\u00a0\u202f-]/g, "");
	if (/^[A-Z]{3}$/.test(marker)) return marker;
	return CURRENCY_SYMBOLS[marker] ?? null;
};

/** "July 31, 2018 at 12:12:58 AM GMT" → "2018-07-31". */
const parsePaidOn = (text: string): string | null => {
	const [, monthName, day, year] =
		/^([A-Z][a-z]+) (\d{1,2}), (\d{4})\b/.exec(text) ?? [];
	const month = MONTHS.indexOf(monthName ?? "") + 1;
	if (!month || !day || !year) return null;
	return `${year}-${String(month).padStart(2, "0")}-${day.padStart(2, "0")}`;
};

// Rows that would be totals, not items: a layout this parser does not read.
const NOT_AN_ITEM = /^(subtotal|total|tax|vat|discount|shipping|amount|refund)/i;

const valueAfter = (lines: string[], label: string, from = 0) => {
	const index = lines.indexOf(label, from);
	return index === -1 ? null : { index, value: lines[index + 1] ?? null };
};

/**
 * Parse the page behind a Stripe payment receipt that has no invoice.
 *
 * Returns null for any layout other than the one above, so a caller can fall
 * back to another reader with the page it already fetched. Never throws.
 */
export const parseStripePaymentReceiptPage = (
	html: string,
): StripePaymentReceipt | null => {
	const lines = receiptTextLines(html);

	const merchantName = lines
		.map((line) => /^Receipt from (.+)$/.exec(line)?.[1])
		.find(Boolean);
	const receiptNumber = lines
		.map((line) => /^Receipt #(\S+)$/.exec(line)?.[1])
		.find(Boolean);
	const headline = valueAfter(lines, "Amount paid");
	const paid = valueAfter(lines, "Date paid");
	const summary = lines.indexOf("Summary");
	if (!merchantName || !receiptNumber || !headline?.value || !paid?.value)
		return null;
	if (summary === -1) return null;

	const paidOn = parsePaidOn(paid.value);
	const amountPaid = parseReceiptAmount(headline.value);
	const currency = amountCurrency(headline.value);
	if (!paidOn || amountPaid === null || !currency) return null;

	const footer = valueAfter(lines, "Amount paid", summary);
	if (!footer?.value) return null;
	const itemLines = lines.slice(summary + 1, footer.index);
	if (itemLines.length === 0 || itemLines.length % 2 !== 0) return null;

	const items: StripePaymentReceipt["items"] = [];
	for (let i = 0; i < itemLines.length; i += 2) {
		const description = itemLines[i] ?? "";
		const rawAmount = itemLines[i + 1] ?? "";
		const amount = parseReceiptAmount(rawAmount);
		if (NOT_AN_ITEM.test(description)) return null;
		if (amount === null || amountCurrency(rawAmount) !== currency) return null;
		items.push({ description, amount });
	}

	const total = roundToFourDecimals(
		items.reduce((sum, item) => sum + item.amount, 0),
	);
	if (total !== amountPaid || parseReceiptAmount(footer.value) !== amountPaid)
		return null;

	const merchantEmail =
		lines
			.map((line) => /contact us at (\S+@[^\s,]+?)[.,]?(?:\s|$)/.exec(line)?.[1])
			.find(Boolean) ?? null;

	return {
		merchantName,
		merchantEmail,
		receiptNumber,
		paidOn,
		currency,
		amountPaid,
		items,
	};
};
