import type Stripe from "stripe";
import { describe, expect, it } from "vitest";
import {
	buildUblCreditNoteDocument,
	buildUblCreditNoteFromStripeCreditNote,
	buildUblInvoiceDocument,
	buildUblInvoiceFromStripeInvoice,
	UblBuildError,
	type BuildUblInvoiceParams,
	type UblSupplier,
} from "../index";
import {
	schematronConfigured,
	schematronRequired,
	validatePintAunz,
} from "./pint-aunz-schematron";

// Australian and New Zealand documents, written to PINT A-NZ. Every document
// built here is also run through the official PINT A-NZ schematron when it is
// available (see pint-aunz-schematron.ts), so these tests state what the
// network accepts, not only what this package intends.

const SELLER_ABN = "51824753556";
const BUYER_ABN = "53004085616";
const SELLER_NZBN = "9429041234563";
const BUYER_NZBN = "9429033591476";

const australianSupplier = (overrides: Partial<UblSupplier> = {}): UblSupplier => ({
	name: "Acme Pty Ltd",
	countryCode: "AU",
	address: {
		line1: "1 George Street",
		city: "Sydney",
		postal_code: "2000",
		state: "NSW",
		country: "AU",
	},
	companyNumber: SELLER_ABN,
	vatNumber: SELLER_ABN,
	vatStatus: "subject",
	peppolID: `0151:${SELLER_ABN}`,
	...overrides,
});

const newZealandSupplier = (overrides: Partial<UblSupplier> = {}): UblSupplier => ({
	name: "Kiwi Widgets Ltd",
	countryCode: "NZ",
	address: {
		line1: "1 Queen Street",
		city: "Auckland",
		postal_code: "1010",
		country: "NZ",
	},
	companyNumber: SELLER_NZBN,
	vatNumber: "123-456-789",
	vatStatus: "subject",
	peppolID: `0088:${SELLER_NZBN}`,
	...overrides,
});

const belgianSupplier: UblSupplier = {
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
};

type TaxAmount = {
	amount: number;
	inclusive?: boolean;
	taxability_reason?: string | null;
	tax_rate: { percentage: number };
};

const line = (amount: number, tax: TaxAmount[], description = "Widget") => ({
	description,
	amount,
	quantity: 1,
	tax_amounts: tax,
	discount_amounts: [],
});

const gst = (amount: number, percentage = 10, inclusive = false): TaxAmount => ({
	amount,
	inclusive,
	taxability_reason: "standard_rated",
	tax_rate: { percentage },
});

const australianInvoice = (overrides: Record<string, unknown> = {}) =>
	({
		id: "in_au_1",
		object: "invoice",
		number: "AU-0001",
		customer_name: "Trotters Trading Co Pty Ltd",
		customer_email: "accounts@trotters.example",
		customer_address: {
			line1: "100 Queen Street",
			line2: null,
			city: "Melbourne",
			postal_code: "3000",
			state: "VIC",
			country: "AU",
		},
		customer_tax_ids: [{ type: "au_abn", value: BUYER_ABN }],
		currency: "aud",
		subtotal: 10000,
		total: 11000,
		total_excluding_tax: 10000,
		amount_due: 11000,
		amount_paid: 0,
		status: "open",
		created: 1765324800,
		status_transitions: { finalized_at: 1765324800 },
		due_date: 1767916800,
		description: "Consulting",
		lines: {
			object: "list",
			has_more: false,
			url: "/v1/invoices/in_au_1/lines",
			data: [line(10000, [gst(1000)])],
		},
		...overrides,
	}) as unknown as Stripe.Invoice;

const build = (params: Omit<BuildUblInvoiceParams, "specification">) =>
	buildUblInvoiceFromStripeInvoice({ ...params, specification: "pint-aunz" });

/** The fatal assertions of the official schematron, when it is available. */
const fatalFailures = (xml: string) =>
	schematronConfigured
		? validatePintAunz(xml).filter((failure) => failure.flag === "fatal")
		: [];

// The first validation compiles the official schematron, which takes around
// five seconds on a CI runner: past vitest's default timeout.
describe.runIf(schematronRequired)(
	"the PINT A-NZ schematron",
	{ timeout: 60_000 },
	() => {
		it("is configured", () => {
			expect(schematronConfigured).toBe(true);
		});

		it("rejects the same invoice written to BIS Billing 3.0", () => {
			const xml = buildUblInvoiceFromStripeInvoice({
				invoice: australianInvoice(),
				supplier: australianSupplier(),
			});
			expect(validatePintAunz(xml).map((failure) => failure.id)).toContain(
				"aligned-ibrp-001-aunz",
			);
		});
	},
);

describe("an Australian invoice", () => {
	it("is written to PINT A-NZ, in GST, with both parties' ABNs", () => {
		const doc = buildUblInvoiceDocument({
			invoice: australianInvoice(),
			supplier: australianSupplier(),
			specification: "pint-aunz",
		});
		expect(doc.customizationId).toBe("urn:peppol:pint:billing-1@aunz-1");
		expect(doc.profileId).toBe("urn:peppol:bis:billing");
		expect(doc.seller.vatId).toBe(SELLER_ABN);
		expect(doc.seller.companyId).toEqual({ value: SELLER_ABN, scheme: "0151" });
		expect(doc.buyer.companyId).toEqual({ value: BUYER_ABN, scheme: "0151" });
		expect(doc.buyer.endpoint).toEqual({ scheme: "0151", value: BUYER_ABN });
		expect(doc.lines[0]?.taxCategory).toEqual({ id: "S", percent: 10 });

		const xml = build({
			invoice: australianInvoice(),
			supplier: australianSupplier(),
		});
		expect(xml).toContain(
			"<cbc:CustomizationID>urn:peppol:pint:billing-1@aunz-1</cbc:CustomizationID>",
		);
		expect(xml).toContain("<cbc:ID>GST</cbc:ID>");
		expect(xml).not.toContain("<cbc:ID>VAT</cbc:ID>");
		expect(xml).toContain(`<cbc:CompanyID>${SELLER_ABN}</cbc:CompanyID>`);
		expect(fatalFailures(xml)).toEqual([]);
	});

	it("states Stripe's GST on a tax-inclusive price", () => {
		// 110.00 inclusive of 10% GST is 100.00 + 10.00.
		const invoice = australianInvoice({
			subtotal: 11000,
			lines: {
				object: "list",
				has_more: false,
				url: "/v1/invoices/in_au_1/lines",
				data: [line(11000, [gst(1000, 10, true)])],
			},
		});
		const doc = buildUblInvoiceDocument({
			invoice,
			supplier: australianSupplier(),
			specification: "pint-aunz",
		});
		expect(doc.taxTotal.taxAmount).toBe(10);
		expect(doc.monetaryTotal.taxInclusiveAmount).toBe(110);
		expect(
			fatalFailures(build({ invoice, supplier: australianSupplier() })),
		).toEqual([]);
	});

	it("puts GST-free lines in their own zero-rated breakdown", () => {
		const invoice = australianInvoice({
			subtotal: 15000,
			total: 16000,
			total_excluding_tax: 15000,
			amount_due: 16000,
			lines: {
				object: "list",
				has_more: false,
				url: "/v1/invoices/in_au_1/lines",
				data: [
					line(10000, [gst(1000)], "Consulting"),
					line(
						5000,
						[
							{
								amount: 0,
								taxability_reason: "zero_rated",
								tax_rate: { percentage: 0 },
							},
						],
						"Basic food",
					),
				],
			},
		});
		const doc = buildUblInvoiceDocument({
			invoice,
			supplier: australianSupplier(),
			specification: "pint-aunz",
		});
		expect(doc.taxTotal.subtotals.map((subtotal) => subtotal.category?.id)).toEqual(
			["S", "Z"],
		);
		expect(
			fatalFailures(build({ invoice, supplier: australianSupplier() })),
		).toEqual([]);
	});

	it("carries shipping as a GST-rated charge", () => {
		const invoice = australianInvoice({
			total: 12100,
			total_excluding_tax: 11000,
			amount_due: 12100,
			shipping_cost: {
				amount_subtotal: 1000,
				amount_tax: 100,
				amount_total: 1100,
				taxes: [
					{
						amount: 100,
						taxability_reason: "standard_rated",
						rate: { percentage: 10 },
					},
				],
			},
		});
		const doc = buildUblInvoiceDocument({
			invoice,
			supplier: australianSupplier(),
			specification: "pint-aunz",
		});
		expect(doc.allowanceCharges?.[0]?.taxCategory).toEqual({
			id: "S",
			percent: 10,
		});
		expect(doc.taxTotal.taxAmount).toBe(11);
		expect(
			fatalFailures(build({ invoice, supplier: australianSupplier() })),
		).toEqual([]);
	});

	it("states no tax at all from a seller not registered for GST", () => {
		const invoice = australianInvoice({
			total: 10000,
			total_excluding_tax: 10000,
			amount_due: 10000,
			lines: {
				object: "list",
				has_more: false,
				url: "/v1/invoices/in_au_1/lines",
				data: [line(10000, [])],
			},
		});
		const supplier = australianSupplier({
			vatNumber: null,
			vatStatus: "not_subject",
		});
		const doc = buildUblInvoiceDocument({
			invoice,
			supplier,
			specification: "pint-aunz",
		});
		expect(doc.lines[0]?.taxCategory).toEqual({
			id: "O",
			exemptionReason: "Seller not registered for GST",
		});
		expect(doc.taxTotal.taxAmount).toBe(0);
		const xml = build({ invoice, supplier });
		expect(xml).not.toContain("<cbc:Percent>");
		expect(fatalFailures(xml)).toEqual([]);
	});

	it("takes the buyer's ABN from the endpoint it was found at", () => {
		const invoice = australianInvoice({ customer_tax_ids: [] });
		const params = {
			invoice,
			supplier: australianSupplier(),
			customerEndpoint: { scheme: "0151", value: BUYER_ABN },
		};
		const doc = buildUblInvoiceDocument({ ...params, specification: "pint-aunz" });
		expect(doc.buyer.companyId).toEqual({ value: BUYER_ABN, scheme: "0151" });
		expect(fatalFailures(build(params))).toEqual([]);
	});

	it("refuses an Australian buyer whose ABN it does not have", () => {
		expect(() =>
			build({
				invoice: australianInvoice({ customer_tax_ids: [] }),
				supplier: australianSupplier(),
			}),
		).toThrow(/aligned-ibr-004-aunz/);
	});

	it("refuses a reverse-charged line, which A-NZ has no category for", () => {
		const invoice = australianInvoice({
			total: 10000,
			total_excluding_tax: 10000,
			lines: {
				object: "list",
				has_more: false,
				url: "/v1/invoices/in_au_1/lines",
				data: [
					line(10000, [
						{
							amount: 0,
							taxability_reason: "reverse_charge",
							tax_rate: { percentage: 0 },
						},
					]),
				],
			},
		});
		expect(() => build({ invoice, supplier: australianSupplier() })).toThrow(
			UblBuildError,
		);
	});

	it("names GST, not VAT, when the totals are not Stripe's", () => {
		expect(() =>
			build({
				invoice: australianInvoice({ total: 11001 }),
				supplier: australianSupplier(),
			}),
		).toThrow(/GST/);
	});

	it("is still BIS Billing 3.0 unless PINT A-NZ is asked for", () => {
		const doc = buildUblInvoiceDocument({
			invoice: australianInvoice(),
			supplier: australianSupplier(),
		});
		expect(doc.customizationId).toBeUndefined();
	});
});

describe("an Australian credit note", () => {
	it("is written to PINT A-NZ and references its invoice", () => {
		const creditNote = {
			id: "cn_au_1",
			object: "credit_note",
			number: "AU-0001-CN-01",
			currency: "aud",
			created: 1765411200,
			effective_at: 1765411200,
			memo: "Refund",
			subtotal: 10000,
			total: 11000,
			total_excluding_tax: 10000,
			lines: {
				object: "list",
				has_more: false,
				url: "/v1/credit_notes/cn_au_1/lines",
				data: [
					{
						id: "cnli_1",
						object: "credit_note_line_item",
						amount: 10000,
						description: "Refunded consulting",
						discount_amount: 0,
						quantity: 1,
						taxes: [
							{
								amount: 1000,
								taxability_reason: "standard_rated",
								tax_behavior: "exclusive",
								tax_rate_details: { tax_rate: { percentage: 10 } },
							},
						],
						type: "invoice_line_item",
						unit_amount: 10000,
					},
				],
			},
		} as unknown as Stripe.CreditNote;
		const params = {
			creditNote,
			invoice: australianInvoice(),
			supplier: australianSupplier(),
			specification: "pint-aunz" as const,
		};
		const doc = buildUblCreditNoteDocument(params);
		expect(doc.customizationId).toBe("urn:peppol:pint:billing-1@aunz-1");
		expect(doc.billingReference).toEqual({ invoiceId: "AU-0001" });
		expect(fatalFailures(buildUblCreditNoteFromStripeCreditNote(params))).toEqual(
			[],
		);
	});
});

describe("a New Zealand invoice", () => {
	const newZealandInvoice = () =>
		australianInvoice({
			id: "in_nz_1",
			number: "NZ-0001",
			currency: "nzd",
			customer_name: "Harbour Supplies Ltd",
			customer_address: {
				line1: "2 Lambton Quay",
				line2: null,
				city: "Wellington",
				postal_code: "6011",
				state: null,
				country: "NZ",
			},
			customer_tax_ids: [{ type: "nz_gst", value: "987-654-321" }],
			total: 11500,
			amount_due: 11500,
			lines: {
				object: "list",
				has_more: false,
				url: "/v1/invoices/in_nz_1/lines",
				data: [line(10000, [gst(1500, 15)])],
			},
		});

	it("states the NZBNs as legal entities and the GST numbers bare", () => {
		const params = {
			invoice: newZealandInvoice(),
			supplier: newZealandSupplier(),
			customerEndpoint: { scheme: "0088", value: BUYER_NZBN },
		};
		const doc = buildUblInvoiceDocument({ ...params, specification: "pint-aunz" });
		expect(doc.seller.companyId).toEqual({ value: SELLER_NZBN, scheme: "0088" });
		expect(doc.seller.vatId).toBe("123-456-789");
		// The buyer's GST number is its tax registration, not its NZBN.
		expect(doc.buyer.vatId).toBe("987-654-321");
		expect(doc.buyer.companyId).toEqual({ value: BUYER_NZBN, scheme: "0088" });
		expect(doc.lines[0]?.taxCategory).toEqual({ id: "S", percent: 15 });
		expect(fatalFailures(build(params))).toEqual([]);
	});
});

describe("a European seller invoicing an Australian buyer", () => {
	it("states the supply as not subject to GST when Stripe collected none", () => {
		const invoice = australianInvoice({
			currency: "eur",
			customer_tax_ids: [{ type: "au_abn", value: BUYER_ABN }],
			total: 10000,
			total_excluding_tax: 10000,
			amount_due: 10000,
			lines: {
				object: "list",
				has_more: false,
				url: "/v1/invoices/in_au_1/lines",
				data: [
					line(10000, [
						{
							amount: 0,
							taxability_reason: "not_collecting",
							tax_rate: { percentage: 0 },
						},
					]),
				],
			},
		});
		const doc = buildUblInvoiceDocument({
			invoice,
			supplier: belgianSupplier,
			specification: "pint-aunz",
		});
		expect(doc.lines[0]?.taxCategory).toEqual({
			id: "O",
			exemptionReason: "GST not collected",
		});
		// The Belgian seller keeps its prefixed VAT number and enterprise number.
		expect(doc.seller.vatId).toBe("BE0800279001");
		expect(fatalFailures(build({ invoice, supplier: belgianSupplier }))).toEqual(
			[],
		);
	});
});
