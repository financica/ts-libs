import type Stripe from "stripe";
import { describe, expect, it, vi } from "vitest";
import {
	retrieveStripeCreditNoteForUbl,
	retrieveStripeInvoiceForUbl,
} from "../retrieve";

const clientReturning = (creditNote: unknown) => {
	const retrieve = vi.fn().mockResolvedValue(creditNote);
	return { retrieve, stripe: { creditNotes: { retrieve } } as unknown as Stripe };
};

describe("retrieveStripeCreditNoteForUbl", () => {
	it("returns the credit note and its expanded invoice from one call", async () => {
		const invoice = { id: "in_1", number: "INV-1" };
		const { retrieve, stripe } = clientReturning({ id: "cn_1", invoice });
		const result = await retrieveStripeCreditNoteForUbl(stripe, "cn_1");
		expect(result).toEqual({ creditNote: { id: "cn_1", invoice }, invoice });
		expect(retrieve).toHaveBeenCalledOnce();
		expect(retrieve.mock.calls[0]?.[1]?.expand).toEqual(
			expect.arrayContaining([
				"invoice.customer",
				"lines.data.taxes.tax_rate_details.tax_rate",
			]),
		);
	});

	it("throws when Stripe leaves the invoice unexpanded", async () => {
		const { stripe } = clientReturning({ id: "cn_1", invoice: "in_1" });
		await expect(retrieveStripeCreditNoteForUbl(stripe, "cn_1")).rejects.toThrow(
			"cn_1",
		);
	});
});

describe("retrieving every line", () => {
	const line = (id: string) => ({ id });

	it("appends the further pages of an invoice's lines", async () => {
		const invoice = {
			id: "in_1",
			lines: { data: [line("il_1"), line("il_2")], has_more: true },
		};
		const listLineItems = vi
			.fn()
			.mockResolvedValueOnce({ data: [line("il_3")], has_more: true })
			.mockResolvedValueOnce({ data: [line("il_4")], has_more: false });
		const stripe = {
			invoices: { retrieve: vi.fn().mockResolvedValue(invoice), listLineItems },
		} as unknown as Stripe;

		const result = await retrieveStripeInvoiceForUbl(stripe, "in_1");

		expect(result.lines.data.map((l) => l.id)).toEqual([
			"il_1",
			"il_2",
			"il_3",
			"il_4",
		]);
		expect(result.lines.has_more).toBe(false);
		expect(listLineItems.mock.calls.map((call) => call[1]?.starting_after)).toEqual(
			["il_2", "il_3"],
		);
		expect(listLineItems.mock.calls[0]?.[1]?.expand).toEqual(
			expect.arrayContaining(["data.taxes.tax_rate_details.tax_rate"]),
		);
	});

	it("asks for no further page when the invoice came whole", async () => {
		const listLineItems = vi.fn();
		const stripe = {
			invoices: {
				retrieve: vi.fn().mockResolvedValue({
					id: "in_1",
					lines: { data: [line("il_1")], has_more: false },
				}),
				listLineItems,
			},
		} as unknown as Stripe;
		await retrieveStripeInvoiceForUbl(stripe, "in_1");
		expect(listLineItems).not.toHaveBeenCalled();
	});

	it("appends the further pages of a credit note's lines", async () => {
		const creditNote = {
			id: "cn_1",
			invoice: { id: "in_1" },
			lines: { data: [line("cnli_1")], has_more: true },
		};
		const listLineItems = vi
			.fn()
			.mockResolvedValueOnce({ data: [line("cnli_2")], has_more: false });
		const stripe = {
			creditNotes: {
				retrieve: vi.fn().mockResolvedValue(creditNote),
				listLineItems,
			},
		} as unknown as Stripe;

		const result = await retrieveStripeCreditNoteForUbl(stripe, "cn_1");

		expect(result.creditNote.lines.data.map((l) => l.id)).toEqual([
			"cnli_1",
			"cnli_2",
		]);
		expect(result.creditNote.lines.has_more).toBe(false);
	});
});
