import type Stripe from "stripe";
import { describe, expect, it, vi } from "vitest";
import { retrieveStripeCreditNoteForUbl } from "../retrieve";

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
