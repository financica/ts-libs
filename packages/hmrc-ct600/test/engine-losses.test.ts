/**
 * Trading losses, checked against the Company Taxation Manual's worked
 * examples. CTM04540 is dated 2001 in the manual; its figures are replayed on a
 * current period because s37 has not changed and the engine only computes
 * periods ending on or after 1 April 2023.
 */
import { describe, expect, it } from "vitest";
import { relevantMaximum } from "../src/index.js";
import { computed, gbp, trading } from "./engine-helpers.js";

describe("CTA 2010 s37 carry-back", () => {
	it("CTM04505: GBP 15,000 loss, GBP 10,000 previous profits: GBP 10,000 back, GBP 5,000 forward", () => {
		const c = computed(
			trading("2023-12-01", "2024-11-30", -15_000, {
				losses: {
					currentYearClaim: true,
					carryBackAvailableProfits: gbp(10_000),
				},
			}),
		);
		expect(c.losses.arising).toBe(gbp(15_000));
		expect(c.losses.carriedBack).toBe(gbp(10_000));
		expect(c.losses.carriedForwardPost2017).toBe(gbp(5_000));
		expect(c.boxes.b780).toBe(gbp(15_000));
		expect(c.boxes.b315).toBe(0);
	});

	it("CTM04540 example 1: GBP 35,000 loss, GBP 20,000 other profits, then GBP 10,000 + GBP 5,000 back", () => {
		// Previous 12 months: GBP 10,000 (six months) + half of GBP 20,000 (twelve
		// months, only six inside the window): GBP 20,000 available.
		const c = computed(
			trading("2025-01-01", "2025-12-31", -35_000, {
				nonTradingIncome: { interest: gbp(20_000) },
				losses: {
					currentYearClaim: true,
					carryBackAvailableProfits: gbp(20_000),
				},
			}),
		);
		expect(c.losses.usedCurrentYear).toBe(gbp(20_000));
		expect(c.boxes.b275).toBe(gbp(20_000));
		expect(c.losses.carriedBack).toBe(gbp(15_000));
		expect(c.losses.carriedForwardPost2017).toBe(0);
	});

	it("reports a later period's loss carried back in boxes 275 and 280", () => {
		const c = computed(
			trading("2024-01-01", "2024-12-31", 40_000, {
				losses: { carriedBackFromLaterPeriod: gbp(15_000) },
			}),
		);
		expect(c.boxes.b275).toBe(gbp(15_000));
		expect(c.boxes.b280).toBe(true);
		expect(c.boxes.b315).toBe(gbp(25_000));
	});
});

describe("carried-forward losses (s45, s45A) and the restriction (Part 7ZA)", () => {
	it("CTM05010: GBP 12m profits and the full GBP 5m allowance: GBP 8.5m relieved, GBP 3.5m taxed", () => {
		expect(relevantMaximum(gbp(12_000_000), gbp(5_000_000))).toBe(gbp(8_500_000));
		const c = computed(
			trading("2024-04-01", "2025-03-31", 12_000_000, {
				losses: { broughtForwardPost2017: gbp(10_000_000) },
			}),
		);
		expect(c.boxes.b285).toBe(gbp(8_500_000));
		expect(c.boxes.b315).toBe(gbp(3_500_000));
		expect(c.losses.carriedForwardPost2017).toBe(gbp(1_500_000));
	});

	it("CTM05260 example 3: qualifying profits GBP 21m give a relevant maximum of GBP 13m", () => {
		expect(relevantMaximum(gbp(21_000_000), gbp(5_000_000))).toBe(gbp(13_000_000));
	});

	it("CTM05260 example 4: GBP 2m allocated allowance, qualifying profits GBP 21m: GBP 11.5m", () => {
		expect(relevantMaximum(gbp(21_000_000), gbp(2_000_000))).toBe(gbp(11_500_000));
	});

	it("CTM05130: the allowance is reduced for a period under 12 months", () => {
		const c = computed(
			trading("2024-04-01", "2024-09-30", 1_000, {
				losses: { broughtForwardPost2017: gbp(500) },
			}),
		);
		// 5,000,000 x 183 / 365
		expect(c.losses.deductionsAllowance).toBe(250_684_931);
	});

	it("sets pre-2017 losses against trading profits only (s45, box 160)", () => {
		const c = computed(
			trading("2024-04-01", "2025-03-31", 30_000, {
				nonTradingIncome: { interest: gbp(5_000) },
				losses: { broughtForwardPre2017: gbp(50_000) },
			}),
		);
		expect(c.boxes.b160).toBe(gbp(30_000));
		expect(c.boxes.b165).toBe(0);
		expect(c.boxes.b315).toBe(gbp(5_000));
		expect(c.losses.carriedForwardPre2017).toBe(gbp(20_000));
	});

	it("leaves room for qualifying donations, which cannot be carried forward (s189)", () => {
		const c = computed(
			trading("2024-04-01", "2025-03-31", 30_000, {
				qualifyingCharitableDonations: gbp(2_000),
				losses: { broughtForwardPost2017: gbp(50_000) },
			}),
		);
		expect(c.boxes.b285).toBe(gbp(28_000));
		expect(c.boxes.b305).toBe(gbp(2_000));
		expect(c.boxes.b315).toBe(0);
	});
});
