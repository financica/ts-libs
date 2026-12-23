import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseStripePaymentReceiptPage } from "../src/index.js";

const PAGE = readFileSync(
	join(import.meta.dirname, "fixtures", "payment-receipt-295eur.html"),
	"utf8",
);

describe("parseStripePaymentReceiptPage", () => {
	it("reads the receipt", () => {
		expect(parseStripePaymentReceiptPage(PAGE)).toEqual({
			merchantName: "Example Formations Ltd",
			merchantEmail: "billing@example.com",
			receiptNumber: "1000-0001",
			paidOn: "2018-07-31",
			currency: "EUR",
			amountPaid: 295.2,
			items: [{ description: "Example Formations - Order 10001", amount: 295.2 }],
		});
	});

	it.each([
		["a bare dollar", PAGE.replaceAll("€", "$")],
		[
			"a tax row",
			PAGE.replace(
				">\n        Example Formations - Order 10001",
				">\n        Tax",
			),
		],
		[
			"items that do not add up",
			PAGE.replace("\n            €295.20", "\n            €290.00"),
		],
		["another language", PAGE.replaceAll("Amount paid", "Montant payé")],
		[
			"a refund receipt",
			readFileSync(
				join(import.meta.dirname, "fixtures", "refund-receipt-348usd.html"),
				"utf8",
			),
		],
	])("returns null for %s", (_, html) => {
		expect(html).not.toBe(PAGE);
		expect(parseStripePaymentReceiptPage(html)).toBeNull();
	});
});
