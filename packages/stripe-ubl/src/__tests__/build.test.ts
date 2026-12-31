import { UblBuildError } from "@financica/ubl/build";
import type Stripe from "stripe";
import { describe, expect, it } from "vitest";
import {
	buildUblCreditNoteDocument,
	buildUblInvoiceDocument,
	buildUblInvoiceFromStripeInvoice,
	resolveCreditNoteSettledCents,
	resolvePrepaidAmount,
	serializeUblInvoice,
	type UblSupplier,
} from "../index";

const buildSupplier = (overrides: Partial<UblSupplier> = {}): UblSupplier => ({
	name: "Acme BE",
	countryCode: "BE",
	address: {
		line1: "Rue de la Loi 16",
		city: "Brussels",
		postal_code: "1000",
		country: "BE",
	},
	companyNumber: "0800279001",
	vatNumber: "BE0800279001",
	vatStatus: "subject",
	peppolID: "0208:0800279001",
	...overrides,
});

const buildStripeInvoice = (overrides: Record<string, unknown> = {}) =>
	({
		id: "in_test_123",
		object: "invoice",
		number: "INV-001",
		customer_name: "Test Customer",
		customer_email: "test@example.com",
		customer_address: {
			line1: "Rue Example 1",
			line2: null,
			city: "Brussels",
			postal_code: "1000",
			state: null,
			country: "BE",
		},
		customer_tax_ids: [{ type: "eu_vat", value: "BE0733756597" }],
		currency: "eur",
		subtotal: 10000,
		total: 12100,
		total_excluding_tax: 10000,
		amount_due: 12100,
		amount_paid: 0,
		status: "open",
		created: 1711929600,
		status_transitions: { finalized_at: 1712016000 },
		due_date: 1714521600,
		description: "Test invoice",
		lines: {
			object: "list",
			has_more: false,
			url: "/v1/invoices/in_test_123/lines",
			data: [
				{
					description: "Widget",
					amount: 10000,
					quantity: 2,
					tax_amounts: [{ amount: 2100, tax_rate: { percentage: 21 } }],
					discount_amounts: [],
				},
			],
		},
		...overrides,
	}) as unknown as Stripe.Invoice;

const buildStripeCreditNote = (overrides: Record<string, unknown> = {}) =>
	({
		id: "cn_test_123",
		object: "credit_note",
		number: "CN-001",
		currency: "eur",
		created: 1711929600,
		effective_at: 1712016000,
		memo: "Partial refund",
		subtotal: 10000,
		total: 12100,
		total_excluding_tax: 10000,
		lines: {
			object: "list",
			has_more: false,
			url: "/v1/credit_notes/cn_test_123/lines",
			data: [
				{
					id: "cnli_123",
					object: "credit_note_line_item",
					amount: 10000,
					description: "Refunded widget",
					discount_amount: 0,
					quantity: 2,
					taxes: [
						{
							amount: 2100,
							tax_rate_details: { tax_rate: { percentage: 21 } },
						},
					],
					type: "invoice_line_item",
					unit_amount: 5000,
				},
			],
		},
		...overrides,
	}) as unknown as Stripe.CreditNote;

const linesData = (data: unknown[], url = "/v1/invoices/in_test_123/lines") => ({
	object: "list",
	has_more: false,
	url,
	data,
});

describe("buildUblInvoiceDocument", () => {
	it("converts a basic Stripe invoice", () => {
		const doc = buildUblInvoiceDocument({
			invoice: buildStripeInvoice(),
			supplier: buildSupplier(),
		});

		expect(doc.documentType).toBe("Invoice");
		expect(doc.id).toBe("INV-001");
		expect(doc.currency).toBe("EUR");
		expect(doc.monetaryTotal.taxExclusiveAmount).toBe(100);
		expect(doc.taxTotal.taxAmount).toBe(21);
		expect(doc.monetaryTotal.taxInclusiveAmount).toBe(121);
		expect(doc.monetaryTotal.payableAmount).toBe(121);
		expect(doc.seller.name).toBe("Acme BE");
		expect(doc.seller.endpoint).toEqual({ scheme: "0208", value: "0800279001" });
		expect(doc.seller.companyId).toEqual({ value: "0800279001", scheme: "0208" });
		expect(doc.buyer.name).toBe("Test Customer");
		expect(doc.buyer.vatId).toBe("BE0733756597");
		// The VAT-only customer must still get a routable Peppol endpoint: a
		// Belgian VAT number gives the enterprise number under 0208.
		expect(doc.buyer.endpoint).toEqual({
			scheme: "0208",
			value: "0733756597",
		});
	});

	it("carries the memo as the BT-22 note and the footer as the payment terms", () => {
		const doc = buildUblInvoiceDocument({
			invoice: buildStripeInvoice({ footer: "Payable within 30 days" }),
			supplier: buildSupplier(),
		});
		expect(doc.note).toBe("Test invoice");
		expect(doc.paymentTermsNote).toBe("Payable within 30 days");
		const bare = buildUblInvoiceDocument({
			invoice: buildStripeInvoice({ description: null, footer: "  " }),
			supplier: buildSupplier(),
		});
		expect(bare.note).toBeUndefined();
		expect(bare.paymentTermsNote).toBeUndefined();
	});

	it("reports the VAT Stripe charged, not taxable × rate", () => {
		const doc = buildUblInvoiceDocument({
			invoice: buildStripeInvoice({
				subtotal: 50050,
				total: 60560,
				total_excluding_tax: 50050,
				lines: linesData([
					{
						description: "Widget",
						amount: 50050,
						quantity: 1,
						tax_amounts: [{ amount: 10510, tax_rate: { percentage: 21 } }],
						discount_amounts: [],
					},
				]),
			}),
			supplier: buildSupplier(),
		});

		expect(doc.monetaryTotal.taxExclusiveAmount).toBe(500.5);
		// 500.50 × 21% = 105.105, which rounds to 105.11. Stripe charged 105.10,
		// and that is what the buyer owes.
		expect(doc.taxTotal.subtotals[0]?.taxAmount).toBe(105.1);
		expect(doc.taxTotal.taxAmount).toBe(105.1);
		expect(doc.monetaryTotal.taxInclusiveAmount).toBe(605.6);
	});

	it("uses finalized_at as the issue date and due_date as the due date", () => {
		const finalizedAt = Math.floor(Date.UTC(2026, 3, 30, 14) / 1000);
		const doc = buildUblInvoiceDocument({
			invoice: buildStripeInvoice({
				status_transitions: { finalized_at: finalizedAt },
				created: finalizedAt - 86400 * 5,
			}),
			supplier: buildSupplier(),
		});
		expect(doc.issueDate).toBe("2026-04-30");
		expect(doc.dueDate).toBe("2024-05-01");
	});

	it("falls back the due date to the issue date when Stripe has none (BR-CO-25)", () => {
		// `charge_automatically` invoices carry no due_date; without a fallback the
		// UBL would omit BT-9 and BT-20 and Peppol rejects any positive payable.
		// Still open here, so there *is* a positive payable to cover.
		const finalizedAt = Math.floor(Date.UTC(2026, 3, 11, 9) / 1000);
		const doc = buildUblInvoiceDocument({
			invoice: buildStripeInvoice({
				collection_method: "charge_automatically",
				due_date: null,
				status: "open",
				amount_due: 12100,
				amount_paid: 0,
				status_transitions: { finalized_at: finalizedAt },
			}),
			supplier: buildSupplier(),
		});
		expect(doc.issueDate).toBe("2026-04-11");
		expect(doc.dueDate).toBe("2026-04-11");
		expect(doc.monetaryTotal.payableAmount).toBe(121);
	});

	it("invents no due date for a settled invoice with none (BR-CO-25 moot)", () => {
		// Once BT-113 is emitted a paid invoice reports a payable amount of 0, so
		// BR-CO-25 no longer applies and fabricating a due date would put a date
		// on the wire for an invoice that is not due.
		const finalizedAt = Math.floor(Date.UTC(2026, 3, 11, 9) / 1000);
		const doc = buildUblInvoiceDocument({
			invoice: buildStripeInvoice({
				collection_method: "charge_automatically",
				due_date: null,
				status: "paid",
				amount_due: 0,
				amount_paid: 12100,
				status_transitions: { finalized_at: finalizedAt },
			}),
			supplier: buildSupplier(),
		});
		expect(doc.monetaryTotal.payableAmount).toBe(0);
		expect(doc.dueDate).toBeUndefined();
	});

	it("keeps a due date Stripe did supply even once settled", () => {
		const doc = buildUblInvoiceDocument({
			invoice: buildStripeInvoice({ status: "paid", amount_paid: 12100 }),
			supplier: buildSupplier(),
		});
		expect(doc.monetaryTotal.payableAmount).toBe(0);
		expect(doc.dueDate).toBe("2024-05-01");
	});

	it("defaults the buyer reference to the document number (PEPPOL-EN16931-R003)", () => {
		const base = { invoice: buildStripeInvoice(), supplier: buildSupplier() };
		expect(buildUblInvoiceDocument(base).buyerReference).toBe("INV-001");
		expect(
			buildUblInvoiceDocument({ ...base, buyerReference: "Dept 7" })
				.buyerReference,
		).toBe("Dept 7");
	});

	it("refuses a draft without a number rather than using the Stripe id", () => {
		expect(() =>
			buildUblInvoiceDocument({
				invoice: buildStripeInvoice({ number: null, status: "draft" }),
				supplier: buildSupplier(),
			}),
		).toThrow(UblBuildError);
	});

	it("rejects an invalid currency", () => {
		expect(() =>
			buildUblInvoiceDocument({
				invoice: buildStripeInvoice({ currency: "EU" as unknown as string }),
				supplier: buildSupplier(),
			}),
		).toThrowError(/Invalid currency/);
	});

	it("classifies reverse-charge lines as category AE with a reason", () => {
		const doc = buildUblInvoiceDocument({
			invoice: buildStripeInvoice({
				subtotal: 10000,
				total: 10000,
				total_excluding_tax: 10000,
				lines: linesData([
					{
						description: "Intra-EU service",
						amount: 10000,
						quantity: 1,
						tax_amounts: [
							{ amount: 0, taxability_reason: "reverse_charge" },
						],
						discount_amounts: [],
					},
				]),
			}),
			supplier: buildSupplier(),
		});

		expect(doc.lines[0]?.taxCategory?.id).toBe("AE");
		expect(doc.lines[0]?.taxCategory?.exemptionReason).toBe("Reverse charge");
		expect(doc.taxTotal.taxAmount).toBe(0);
	});

	it("classifies zero_rated lines as category Z", () => {
		const doc = buildUblInvoiceDocument({
			invoice: buildStripeInvoice({
				subtotal: 10000,
				total: 10000,
				total_excluding_tax: 10000,
				lines: linesData([
					{
						description: "Zero-rated export",
						amount: 10000,
						quantity: 1,
						tax_amounts: [{ amount: 0, taxability_reason: "zero_rated" }],
						discount_amounts: [],
					},
				]),
			}),
			supplier: buildSupplier(),
		});
		expect(doc.lines[0]?.taxCategory?.id).toBe("Z");
	});

	it("reads VAT from line.taxes when tax_amounts is empty", () => {
		const doc = buildUblInvoiceDocument({
			invoice: buildStripeInvoice({
				subtotal: 15000,
				total: 18150,
				total_excluding_tax: 15000,
				lines: linesData([
					{
						description: "Conference ticket",
						amount: 15000,
						quantity: 1,
						tax_amounts: [],
						taxes: [
							{
								amount: 3150,
								tax_behavior: "exclusive",
								tax_rate_details: { tax_rate: { percentage: 21 } },
								taxability_reason: null,
								taxable_amount: 15000,
								type: "tax_rate_details",
							},
						],
						discount_amounts: [],
					},
				]),
			}),
			supplier: buildSupplier(),
		});

		expect(doc.lines[0]?.taxCategory).toEqual({ id: "S", percent: 21 });
		expect(doc.taxTotal.taxAmount).toBe(31.5);
		expect(doc.taxTotal.subtotals).toHaveLength(1);
	});

	it("uses the post-discount net as the VAT base and line net for discounted lines", () => {
		// 120,00 line with a 36,00 discount and 21% VAT. Tax (17,64) is on the
		// 84,00 net. The line net must be 84,00 and the rate 21% (not 14,70%).
		const doc = buildUblInvoiceDocument({
			invoice: buildStripeInvoice({
				subtotal: 12000,
				total: 10164,
				total_excluding_tax: 8400,
				lines: linesData([
					{
						description: "Consulting",
						amount: 12000,
						quantity: 1,
						tax_amounts: [{ amount: 1764, tax_rate: { percentage: 21 } }],
						discount_amounts: [{ amount: 3600 }],
					},
				]),
			}),
			supplier: buildSupplier(),
		});

		expect(doc.lines[0]?.lineExtensionAmount).toBe(84);
		expect(doc.lines[0]?.taxCategory).toEqual({ id: "S", percent: 21 });
		expect(doc.monetaryTotal.taxExclusiveAmount).toBe(84);
		expect(doc.taxTotal.taxAmount).toBe(17.64);
		expect(doc.monetaryTotal.taxInclusiveAmount).toBe(101.64);
	});

	it("takes the VAT out of a tax-inclusive line before deriving its net and rate", () => {
		// A real NO invoice (INV-11209): both lines 25% inclusive. Treating
		// `line.amount` as the net sent it as 20% VAT, payable 12068.16 NOK
		// instead of 12571.00.
		const inclusive25 = (amount: number, taxableAmount: number) => ({
			amount,
			taxable_amount: taxableAmount,
			tax_behavior: "inclusive",
			taxability_reason: "standard_rated",
			tax_rate_details: { tax_rate: { percentage: 25 } },
		});
		const doc = buildUblInvoiceDocument({
			invoice: buildStripeInvoice({
				currency: "nok",
				subtotal: 1257100,
				total: 1257100,
				total_excluding_tax: 1005680,
				amount_due: 1257100,
				lines: linesData([
					{
						description: "Frakt",
						amount: 30700,
						quantity: 1,
						taxes: [inclusive25(6140, 24560)],
					},
					{
						description: "3D print",
						amount: 1226400,
						quantity: 1,
						taxes: [inclusive25(245280, 981120)],
					},
				]),
			}),
			supplier: buildSupplier(),
		});

		expect(
			doc.lines.map((l) => [l.lineExtensionAmount, l.taxCategory?.percent]),
		).toEqual([
			[245.6, 25],
			[9811.2, 25],
		]);
		expect(doc.taxTotal.taxAmount).toBe(2514.2);
		expect(doc.monetaryTotal.taxExclusiveAmount).toBe(10056.8);
		expect(doc.monetaryTotal.payableAmount).toBe(12571);
	});

	it("reads an inclusive tax off the legacy tax_amounts shape too", () => {
		const doc = buildUblInvoiceDocument({
			invoice: buildStripeInvoice({
				subtotal: 12100,
				total: 12100,
				total_excluding_tax: 10000,
				lines: linesData([
					{
						description: "Widget",
						amount: 12100,
						quantity: 1,
						tax_amounts: [
							{
								amount: 2100,
								inclusive: true,
								tax_rate: { percentage: 21 },
							},
						],
						discount_amounts: [],
					},
				]),
			}),
			supplier: buildSupplier(),
		});

		expect(doc.lines[0]?.lineExtensionAmount).toBe(100);
		expect(doc.lines[0]?.taxCategory?.percent).toBe(21);
		expect(doc.monetaryTotal.payableAmount).toBe(121);
	});

	it("preserves the VAT rate for fully-discounted lines via expanded tax_rate", () => {
		const doc = buildUblInvoiceDocument({
			invoice: buildStripeInvoice({
				subtotal: 0,
				total: 0,
				total_excluding_tax: 0,
				lines: linesData([
					{
						description: "Fully discounted",
						amount: 10000,
						quantity: 1,
						tax_amounts: [{ amount: 0, tax_rate: { percentage: 21 } }],
						discount_amounts: [{ amount: 10000 }],
					},
				]),
			}),
			supplier: buildSupplier(),
		});
		expect(doc.lines[0]?.taxCategory).toEqual({ id: "S", percent: 21 });
	});

	it("takes the rate from the Stripe tax rate, one VAT breakdown per rate", () => {
		// A plan change: 13.02 on 61.98 is 21.0068%, which must not become a
		// 21.01% line beside the 21% proration credit.
		const rate = { tax_rate_details: { tax_rate: { percentage: 21 } } };
		const doc = buildUblInvoiceDocument({
			invoice: buildStripeInvoice({
				subtotal: 3099,
				total: 3750,
				total_excluding_tax: 3099,
				amount_due: 3750,
				lines: linesData([
					{
						description: "Unused time on Zorg Solo after 10 Dec 2026",
						amount: -3099,
						quantity: 1,
						taxes: [{ amount: -651, tax_behavior: "exclusive", ...rate }],
					},
					{
						description: "Remaining time on Zorg Team 5 after 10 Dec 2026",
						amount: 6198,
						quantity: 1,
						taxes: [{ amount: 1302, tax_behavior: "exclusive", ...rate }],
					},
				]),
			}),
			supplier: buildSupplier(),
		});

		expect(doc.lines.map((line) => line.taxCategory)).toEqual([
			{ id: "S", percent: 21 },
			{ id: "S", percent: 21 },
		]);
		expect(doc.taxTotal.subtotals).toHaveLength(1);
		expect(doc.taxTotal.subtotals[0]?.taxableAmount).toBe(30.99);
		expect(doc.taxTotal.subtotals[0]?.taxAmount).toBe(6.51);
		expect(doc.monetaryTotal.payableAmount).toBe(37.5);
	});

	it("prefers the effective rate Stripe Tax reports over the nominal one", () => {
		const doc = buildUblInvoiceDocument({
			invoice: buildStripeInvoice({
				total: 10600,
				amount_due: 10600,
				lines: linesData([
					{
						description: "Partly taxable",
						amount: 10000,
						quantity: 1,
						tax_amounts: [
							{
								amount: 600,
								tax_rate: { percentage: 12, effective_percentage: 6 },
							},
						],
					},
				]),
			}),
			supplier: buildSupplier(),
		});
		expect(doc.lines[0]?.taxCategory).toEqual({ id: "S", percent: 6 });
	});

	it("keeps a tax-inclusive price at what was charged, to the cent", () => {
		// 69.00 including 21%: Stripe splits it 57.02 + 11.98. 21% of 57.02 is
		// 11.97, so a VAT amount worked out from the rate would make the
		// document 68.99 for an invoice the buyer paid 69.00 on.
		const doc = buildUblInvoiceDocument({
			invoice: buildStripeInvoice({
				subtotal: 6900,
				total: 6900,
				total_excluding_tax: 5702,
				amount_due: 6900,
				lines: linesData([
					{
						description: "Monthly plan",
						amount: 6900,
						quantity: 1,
						taxes: [
							{
								amount: 1198,
								tax_behavior: "inclusive",
								taxable_amount: 5702,
								tax_rate_details: { tax_rate: { percentage: 21 } },
							},
						],
					},
				]),
			}),
			supplier: buildSupplier(),
		});

		expect(doc.lines[0]?.taxCategory).toEqual({ id: "S", percent: 21 });
		expect(doc.taxTotal.subtotals).toEqual([
			{
				taxableAmount: 57.02,
				taxAmount: 11.98,
				category: { id: "S", percent: 21 },
			},
		]);
		expect(doc.monetaryTotal.taxInclusiveAmount).toBe(69);
		expect(doc.monetaryTotal.payableAmount).toBe(69);
	});

	it("carries a shipping cost as a document-level charge, not on a line", () => {
		const doc = buildUblInvoiceDocument({
			invoice: buildStripeInvoice({
				subtotal: 10000,
				total: 15730,
				total_excluding_tax: 13000,
				amount_due: 15730,
				shipping_cost: {
					amount_subtotal: 3000,
					amount_tax: 630,
					amount_total: 3630,
					taxes: [
						{
							amount: 630,
							rate: { percentage: 21 },
							taxability_reason: "standard_rated",
							taxable_amount: 3000,
						},
					],
				},
			}),
			supplier: buildSupplier(),
		});

		expect(doc.lines).toHaveLength(1);
		expect(doc.lines[0]?.lineExtensionAmount).toBe(100);
		expect(doc.allowanceCharges).toEqual([
			{
				chargeIndicator: true,
				amount: 30,
				reason: "Shipping",
				taxCategory: { id: "S", percent: 21 },
			},
		]);
		expect(doc.monetaryTotal.lineExtensionAmount).toBe(100);
		expect(doc.monetaryTotal.chargeTotalAmount).toBe(30);
		expect(doc.monetaryTotal.taxExclusiveAmount).toBe(130);
		expect(doc.taxTotal.taxAmount).toBe(27.3);
		expect(doc.monetaryTotal.taxInclusiveAmount).toBe(157.3);
	});

	it("carries untaxed shipping in the lines' exempt category for a seller outside VAT", () => {
		const doc = buildUblInvoiceDocument({
			invoice: buildStripeInvoice({
				subtotal: 10000,
				total: 13000,
				total_excluding_tax: 13000,
				amount_due: 13000,
				lines: linesData([
					{ description: "Workshop", amount: 10000, quantity: 1, taxes: [] },
				]),
				shipping_cost: {
					amount_subtotal: 3000,
					amount_tax: 0,
					amount_total: 3000,
					taxes: [],
				},
			}),
			supplier: buildSupplier({ vatStatus: "small_business" }),
		});

		// The exemption reason is stated once, in the VAT breakdown.
		expect(doc.allowanceCharges?.[0]?.taxCategory).toEqual({ id: "E", percent: 0 });
		expect(doc.taxTotal.subtotals).toHaveLength(1);
		expect(doc.taxTotal.subtotals[0]?.category?.exemptionReason).toBeTruthy();
		const xml = serializeUblInvoice(doc);
		// Once on the line, once in the breakdown, not on the charge.
		expect(xml.match(/<cbc:TaxExemptionReason>/g)).toHaveLength(2);
		expect(xml).toContain("<cbc:ChargeTotalAmount");
		expect(doc.monetaryTotal.taxInclusiveAmount).toBe(130);
	});

	it("refuses a line whose tax the Stripe rate cannot explain", () => {
		// 21% of 100.00 is 21.00, yet 10.50 was charged. Neither 21% nor a
		// made-up 10.5% is true of this line, so no document is built.
		expect(() =>
			buildUblInvoiceDocument({
				invoice: buildStripeInvoice({
					total: 11050,
					amount_due: 11050,
					lines: linesData([
						{
							description: "Mismatched",
							amount: 10000,
							quantity: 1,
							tax_amounts: [
								{ amount: 1050, tax_rate: { percentage: 21 } },
							],
						},
					]),
				}),
				supplier: buildSupplier(),
			}),
		).toThrow(/line 1: Stripe charged 10\.50 tax on 100\.00 under a 21% tax rate/);
	});

	it("refuses a taxed line that came without its tax rate", () => {
		expect(() =>
			buildUblInvoiceDocument({
				invoice: buildStripeInvoice({
					lines: linesData([
						{
							description: "Unexpanded",
							amount: 10000,
							quantity: 1,
							taxes: [
								{
									amount: 2100,
									tax_behavior: "exclusive",
									tax_rate_details: { tax_rate: "txr_test" },
								},
							],
						},
					]),
				}),
				supplier: buildSupplier(),
			}),
		).toThrow(UblBuildError);
	});

	it("refuses an invoice whose lines were not all retrieved", () => {
		expect(() =>
			buildUblInvoiceDocument({
				invoice: buildStripeInvoice({
					lines: {
						...linesData([
							{
								description: "First of many",
								amount: 10000,
								quantity: 1,
								tax_amounts: [
									{ amount: 2100, tax_rate: { percentage: 21 } },
								],
							},
						]),
						has_more: true,
					},
				}),
				supplier: buildSupplier(),
			}),
		).toThrow(/more lines than were retrieved/);
	});

	it("refuses a document whose lines do not add up to Stripe's totals", () => {
		// The lines say 100.00 + 21.00; Stripe says 200.00 + 42.00. Nothing is
		// moved onto a line to close the gap.
		expect(() =>
			buildUblInvoiceDocument({
				invoice: buildStripeInvoice({
					subtotal: 20000,
					total: 24200,
					total_excluding_tax: 20000,
				}),
				supplier: buildSupplier(),
			}),
		).toThrow(
			/total excluding VAT of the UBL document \(100\.00\) is not Stripe's \(200\.00\)/,
		);
	});

	it("refuses a seller outside VAT whose Stripe invoice charged tax", () => {
		expect(() =>
			buildUblInvoiceDocument({
				invoice: buildStripeInvoice(),
				supplier: buildSupplier({ vatStatus: "small_business" }),
			}),
		).toThrow(/VAT category E at 0%: the tax charged \(21\.00\)/);
	});

	it("falls back to a single line when an untaxed invoice has no lines", () => {
		const doc = buildUblInvoiceDocument({
			invoice: buildStripeInvoice({
				subtotal: 10000,
				total: 10000,
				total_excluding_tax: 10000,
				description: "Consulting services",
				lines: linesData([]),
			}),
			supplier: buildSupplier(),
		});

		expect(doc.lines).toHaveLength(1);
		expect(doc.lines[0]?.description).toBe("Consulting services");
		expect(doc.lines[0]?.lineExtensionAmount).toBe(100);
		expect(doc.lines[0]?.taxCategory).toEqual({ id: "Z", percent: 0 });
	});

	it("refuses a taxed invoice with no lines: there is no rate to read", () => {
		expect(() =>
			buildUblInvoiceDocument({
				invoice: buildStripeInvoice({ lines: linesData([]) }),
				supplier: buildSupplier(),
			}),
		).toThrow(/carries tax but no line items/);
	});

	it("coerces all lines to exempt when the supplier is a franchise (small_business)", () => {
		const doc = buildUblInvoiceDocument({
			invoice: buildStripeInvoice({
				subtotal: 10000,
				total: 10000,
				total_excluding_tax: 10000,
				lines: linesData([
					{
						description: "Item",
						amount: 10000,
						quantity: 1,
						tax_amounts: [],
						discount_amounts: [],
					},
				]),
			}),
			supplier: buildSupplier({ vatStatus: "small_business" }),
		});

		expect(doc.lines[0]?.taxCategory?.id).toBe("E");
		expect(doc.lines[0]?.taxCategory?.exemptionReason).toMatch(/56bis/);
		expect(doc.taxTotal.taxAmount).toBe(0);
	});

	it("does not substitute the supplier country when the customer country is missing", () => {
		const doc = buildUblInvoiceDocument({
			invoice: buildStripeInvoice({
				customer_address: {
					line1: "Unknown Street 1",
					city: "Somewhere",
					postal_code: "0000",
					country: null,
				},
			}),
			supplier: buildSupplier(),
		});
		expect(doc.buyer.address?.countryCode).toBeUndefined();
	});
});

describe("buildUblCreditNoteDocument", () => {
	it("notes the credit reason as #ACD# when there is no memo", () => {
		const base = {
			invoice: buildStripeInvoice(),
			supplier: buildSupplier(),
		};
		expect(
			buildUblCreditNoteDocument({
				...base,
				creditNote: buildStripeCreditNote({
					memo: null,
					reason: "order_change",
				}),
			}).note,
		).toBe("#ACD#order change");
		// The memo wins over the coded reason.
		expect(
			buildUblCreditNoteDocument({
				...base,
				creditNote: buildStripeCreditNote({ reason: "order_change" }),
			}).note,
		).toBe("Partial refund");
	});

	it("marks the document as a credit note referencing the original invoice", () => {
		const doc = buildUblCreditNoteDocument({
			creditNote: buildStripeCreditNote(),
			invoice: buildStripeInvoice(),
			supplier: buildSupplier(),
		});
		expect(doc.documentType).toBe("CreditNote");
		expect(doc.id).toBe("CN-001");
		expect(doc.billingReference).toEqual({ invoiceId: "INV-001" });
		expect(doc.dueDate).toBeUndefined();
	});

	it("derives the customer party from the parent invoice", () => {
		const doc = buildUblCreditNoteDocument({
			creditNote: buildStripeCreditNote(),
			invoice: buildStripeInvoice(),
			supplier: buildSupplier(),
		});
		expect(doc.buyer.name).toBe("Test Customer");
		expect(doc.buyer.vatId).toBe("BE0733756597");
	});

	it("uses effective_at as the issue date", () => {
		const doc = buildUblCreditNoteDocument({
			creditNote: buildStripeCreditNote({ effective_at: 1714521600 }),
			invoice: buildStripeInvoice(),
			supplier: buildSupplier(),
		});
		expect(doc.issueDate).toBe("2024-05-01");
	});

	it("takes the VAT out of a tax-inclusive, discounted line", () => {
		// Observed on a Stripe test credit note: a 100.00 line at 25% inclusive
		// with 10.00 off carries 18.00 tax on a 72.00 taxable amount.
		const doc = buildUblCreditNoteDocument({
			creditNote: buildStripeCreditNote({
				subtotal: 10000,
				total: 9000,
				total_excluding_tax: 7200,
				lines: linesData(
					[
						{
							id: "cnli_inclusive",
							object: "credit_note_line_item",
							amount: 10000,
							description: "Discounted",
							discount_amount: 1000,
							quantity: 1,
							taxes: [
								{
									amount: 1800,
									taxable_amount: 7200,
									tax_behavior: "inclusive",
									taxability_reason: "standard_rated",
									tax_rate_details: { tax_rate: { percentage: 25 } },
								},
							],
							type: "invoice_line_item",
						},
					],
					"/v1/credit_notes/cn_test_123/lines",
				),
			}),
			invoice: buildStripeInvoice(),
			supplier: buildSupplier(),
		});

		expect(doc.lines[0]?.lineExtensionAmount).toBe(72);
		expect(doc.lines[0]?.taxCategory?.percent).toBe(25);
		expect(doc.taxTotal.taxAmount).toBe(18);
		expect(doc.monetaryTotal.payableAmount).toBe(90);
	});

	it("reads the rate from tax_rate_details.tax_rate (real Stripe shape)", () => {
		const doc = buildUblCreditNoteDocument({
			creditNote: buildStripeCreditNote({
				subtotal: 10000,
				total: 1,
				total_excluding_tax: 1,
				lines: linesData(
					[
						{
							id: "cnli_real",
							object: "credit_note_line_item",
							amount: 10000,
							description: "Heavily discounted",
							discount_amount: 9999,
							quantity: 1,
							taxes: [
								{
									amount: 0,
									tax_behavior: "exclusive",
									tax_rate_details: { tax_rate: { percentage: 21 } },
									taxability_reason: null,
									taxable_amount: 1,
									type: "tax_rate_details",
								},
							],
							type: "invoice_line_item",
							unit_amount: 10000,
						},
					],
					"/v1/credit_notes/cn_test_123/lines",
				),
			}),
			invoice: buildStripeInvoice(),
			supplier: buildSupplier(),
		});

		expect(doc.lines[0]?.taxCategory).toEqual({ id: "S", percent: 21 });
	});
	it("takes a credit note line's rate from the Stripe tax rate", () => {
		const doc = buildUblCreditNoteDocument({
			creditNote: buildStripeCreditNote({
				subtotal: 6198,
				total: 7500,
				total_excluding_tax: 6198,
				lines: linesData(
					[
						{
							id: "cnli_prorated",
							object: "credit_note_line_item",
							amount: 6198,
							description:
								"Remaining time on Zorg Team 5 after 10 Dec 2026",
							discount_amount: 0,
							quantity: 1,
							taxes: [
								{
									amount: 1302,
									tax_behavior: "exclusive",
									tax_rate_details: { tax_rate: { percentage: 21 } },
									taxability_reason: null,
									taxable_amount: 6198,
									type: "tax_rate_details",
								},
							],
							type: "invoice_line_item",
						},
					],
					"/v1/credit_notes/cn_test_123/lines",
				),
			}),
			invoice: buildStripeInvoice(),
			supplier: buildSupplier(),
		});

		expect(doc.lines[0]?.taxCategory).toEqual({ id: "S", percent: 21 });
		expect(doc.taxTotal.taxAmount).toBe(13.02);
	});
});

describe("customer Peppol endpoint resolution", () => {
	const endpointOf = (overrides: Record<string, unknown>, opts = {}) =>
		buildUblInvoiceDocument({
			invoice: buildStripeInvoice(overrides),
			supplier: buildSupplier(),
			...opts,
		}).buyer.endpoint;

	it("prefers an explicit Peppol ID over the VAT number", () => {
		expect(
			endpointOf({
				customer_tax_ids: [
					{ type: "eu_vat", value: "BE0733756597" },
					{ type: "peppol_id", value: "0208:0733756597" },
				],
			}),
		).toEqual({ scheme: "0208", value: "0733756597" });
	});

	it("falls back to a GLN under EAS 0088", () => {
		expect(
			endpointOf({
				customer_tax_ids: [{ type: "gln", value: "5400112000011" }],
			}),
		).toEqual({ scheme: "0088", value: "5400112000011" });
	});

	it("maps a Dutch VAT number to EAS 9944", () => {
		expect(
			endpointOf({
				customer_address: { country: "NL" },
				customer_tax_ids: [{ type: "eu_vat", value: "NL123456789B01" }],
			}),
		).toEqual({ scheme: "9944", value: "NL123456789B01" });
	});

	it("honours an explicit endpoint override (e.g. the registered identifier)", () => {
		expect(
			endpointOf(
				{ customer_tax_ids: [{ type: "eu_vat", value: "BE0733756597" }] },
				{ customerEndpoint: { scheme: "0208", value: "0733756597" } },
			),
		).toEqual({ scheme: "0208", value: "0733756597" });
	});

	it("leaves the endpoint absent when no identifier resolves to a scheme", () => {
		expect(
			endpointOf({
				customer_address: { country: "US" },
				customer_tax_ids: [],
			}),
		).toBeUndefined();
	});
});

describe("prepaid amount (BT-113)", () => {
	it("reports nothing prepaid for an unpaid invoice", () => {
		const doc = buildUblInvoiceDocument({
			invoice: buildStripeInvoice({ amount_paid: 0 }),
			supplier: buildSupplier(),
		});
		expect(doc.monetaryTotal.prepaidAmount).toBeUndefined();
		expect(doc.monetaryTotal.payableAmount).toBe(121);
	});

	it("reports a fully paid invoice as settled (BR-CO-16)", () => {
		const doc = buildUblInvoiceDocument({
			invoice: buildStripeInvoice({ status: "paid", amount_paid: 12100 }),
			supplier: buildSupplier(),
		});
		expect(doc.monetaryTotal.taxInclusiveAmount).toBe(121);
		expect(doc.monetaryTotal.prepaidAmount).toBe(121);
		expect(doc.monetaryTotal.payableAmount).toBe(0);
	});

	it("reports a partially paid invoice as the outstanding remainder", () => {
		const doc = buildUblInvoiceDocument({
			invoice: buildStripeInvoice({ amount_paid: 5000, amount_due: 7100 }),
			supplier: buildSupplier(),
		});
		expect(doc.monetaryTotal.prepaidAmount).toBe(50);
		expect(doc.monetaryTotal.payableAmount).toBe(71);
	});

	it("excludes credit-note reductions from BT-113", () => {
		// `amount_due` is also reduced by credit notes, so `total - amount_due`
		// would report 121 prepaid here. Only the 50 actually paid is BT-113; the
		// 21 credited travels as its own document and is netted via BT-25.
		const doc = buildUblInvoiceDocument({
			invoice: buildStripeInvoice({
				amount_paid: 5000,
				amount_due: 5000,
				post_payment_credit_notes_amount: 2100,
			}),
			supplier: buildSupplier(),
		});
		expect(doc.monetaryTotal.prepaidAmount).toBe(50);
		expect(doc.monetaryTotal.payableAmount).toBe(71);
	});

	it("reports a settled document as paid in full, at Stripe's total", () => {
		// 21% of 500.50 would be 105.11 and a 605.61 total; Stripe charged
		// 605.60, the buyer paid 605.60, and nothing is left payable.
		const doc = buildUblInvoiceDocument({
			invoice: buildStripeInvoice({
				subtotal: 50050,
				total: 60560,
				total_excluding_tax: 50050,
				status: "paid",
				amount_paid: 60560,
				due_date: null,
				lines: linesData([
					{
						description: "Widget",
						amount: 50050,
						quantity: 1,
						tax_amounts: [{ amount: 10510, tax_rate: { percentage: 21 } }],
						discount_amounts: [],
					},
				]),
			}),
			supplier: buildSupplier(),
		});
		expect(doc.monetaryTotal.taxInclusiveAmount).toBe(605.6);
		expect(doc.monetaryTotal.prepaidAmount).toBe(605.6);
		expect(doc.monetaryTotal.payableAmount).toBe(0);
		expect(doc.dueDate).toBeUndefined();
	});

	it("serializes cbc:PrepaidAmount before cbc:PayableAmount", () => {
		const xml = buildUblInvoiceFromStripeInvoice({
			invoice: buildStripeInvoice({ status: "paid", amount_paid: 12100 }),
			supplier: buildSupplier(),
		});
		expect(xml).toContain(
			'<cbc:PrepaidAmount currencyID="EUR">121.00</cbc:PrepaidAmount>',
		);
		expect(xml.indexOf("cbc:PrepaidAmount")).toBeLessThan(
			xml.indexOf("cbc:PayableAmount"),
		);
	});

	it("treats a refunded credit note as settled", () => {
		// post_payment: the money already went back via refund / balance credit /
		// out-of-band. Emitting the full total as payable is the double-pay risk.
		const doc = buildUblCreditNoteDocument({
			creditNote: buildStripeCreditNote({
				type: "post_payment",
				pre_payment_amount: 0,
				post_payment_amount: 12100,
			}),
			invoice: buildStripeInvoice(),
			supplier: buildSupplier(),
		});
		expect(doc.monetaryTotal.prepaidAmount).toBe(121);
		expect(doc.monetaryTotal.payableAmount).toBe(0);
	});

	it("leaves a pre-payment credit note fully payable so BT-25 netting works", () => {
		// Nothing was returned to the buyer; the credit only reduced the open
		// invoice's balance. The receiver nets the two documents via BT-25, so the
		// credit note must carry the full amount as payable — see below.
		const doc = buildUblCreditNoteDocument({
			creditNote: buildStripeCreditNote({
				type: "pre_payment",
				pre_payment_amount: 12100,
				post_payment_amount: 0,
			}),
			invoice: buildStripeInvoice(),
			supplier: buildSupplier(),
		});
		expect(doc.monetaryTotal.prepaidAmount).toBeUndefined();
		expect(doc.monetaryTotal.payableAmount).toBe(121);
	});

	it("nets a pre-payment credit note against its parent invoice to zero", () => {
		// The decisive case for excluding pre_payment_amount from BT-113. Both
		// documents go over Peppol; the receiver settles invoice minus credit
		// note. Emitting BT-113 here would make the credit note payable 0 and the
		// buyer would still owe 121 despite having been credited in full.
		const invoice = buildStripeInvoice({ amount_paid: 0 });
		const invoiceDoc = buildUblInvoiceDocument({
			invoice,
			supplier: buildSupplier(),
		});
		const creditNoteDoc = buildUblCreditNoteDocument({
			creditNote: buildStripeCreditNote({
				type: "pre_payment",
				pre_payment_amount: 12100,
				post_payment_amount: 0,
			}),
			invoice,
			supplier: buildSupplier(),
		});

		expect(creditNoteDoc.billingReference?.invoiceId).toBe("INV-001");
		expect(
			(invoiceDoc.monetaryTotal.payableAmount ?? 0) -
				(creditNoteDoc.monetaryTotal.payableAmount ?? 0),
		).toBe(0);
	});

	it("splits a mixed credit note on post_payment_amount", () => {
		const doc = buildUblCreditNoteDocument({
			creditNote: buildStripeCreditNote({
				type: "mixed",
				pre_payment_amount: 7100,
				post_payment_amount: 5000,
			}),
			invoice: buildStripeInvoice(),
			supplier: buildSupplier(),
		});
		expect(doc.monetaryTotal.prepaidAmount).toBe(50);
		expect(doc.monetaryTotal.payableAmount).toBe(71);
	});
});

describe("settlement resolvers", () => {
	it("reads the settled amount from the split, ignoring `type`", () => {
		// `type` is never consulted: it cannot express a mixed credit note on any
		// API version that lacks the split, so trusting it would overstate BT-113.
		expect(
			resolveCreditNoteSettledCents({
				type: "post_payment",
				total: 12100,
				post_payment_amount: 5000,
			} as unknown as Stripe.CreditNote),
		).toBe(5000);
	});

	it("asserts no settlement when the split is missing at runtime", () => {
		expect(
			resolveCreditNoteSettledCents({
				type: "post_payment",
				total: 12100,
			} as unknown as Stripe.CreditNote),
		).toBe(0);
	});

	it("returns undefined when nothing is settled", () => {
		expect(
			resolvePrepaidAmount({
				settledCents: 0,
				grossCents: 12100,
				taxInclusiveAmount: 121,
			}),
		).toBeUndefined();
	});

	it("absorbs an overpayment into a zero payable rather than a negative one", () => {
		expect(
			resolvePrepaidAmount({
				settledCents: 20000,
				grossCents: 12100,
				taxInclusiveAmount: 121,
			}),
		).toBe(121);
	});
});
