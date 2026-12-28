/** Loans to participators (CTA 2010 s455, s458, s464ZA), against CTM61505 and CTM61630. */
import { describe, expect, it } from "vitest";
import { computeS455, s455FilingRate, s455Rate } from "../src/index.js";
import type { LoansToParticipatorsInput, Period, Refusal } from "../src/index.js";
import { computed, gbp, trading } from "./engine-helpers.js";

const run = (period: Period, input: LoansToParticipatorsInput) => {
	const refusals: Refusal[] = [];
	return { result: computeS455(period, input, refusals, []), refusals };
};

describe("CTM61505: the rate is set by the date of each loan", () => {
	it("GBP 2,000 and GBP 5,000 at 25%, GBP 10,000 at 32.5%: GBP 5,000", () => {
		const { result } = run(
			{ start: "2015-10-01", end: "2016-09-30" },
			{
				loans: [
					{ participator: "A", date: "2015-12-16", amount: gbp(2_000) },
					{ participator: "A", date: "2016-03-23", amount: gbp(5_000) },
					{ participator: "A", date: "2016-06-14", amount: gbp(10_000) },
				],
			},
		);
		expect(result.taxChargeable).toBe(gbp(5_000));
	});

	it("33.75% from 6 April 2022 and 35.75% from 6 April 2026 (FA 2026 s4)", () => {
		expect(s455Rate("2026-04-05")).toBe(3375);
		expect(s455Rate("2026-04-06")).toBe(3575);
	});
});

describe("CTM61610: repayment within nine months", () => {
	it("relieves the tax on the part repaid, so only the rest is payable (box 480)", () => {
		const c = computed(
			trading("2024-04-01", "2025-03-31", 10_000, {
				loansToParticipators: {
					loans: [
						{
							participator: "Director",
							date: "2024-06-01",
							amount: gbp(20_000),
							repayments: [
								{
									date: "2025-10-01",
									amount: gbp(15_000),
									kind: "repaid",
								},
							],
						},
					],
				},
			}),
		);
		expect(c.loansToParticipators?.taxChargeable).toBe(gbp(6_750));
		expect(c.loansToParticipators?.reliefEarlierDue).toBe(gbp(5_062.5));
		expect(c.boxes.b480).toBe(gbp(1_687.5));
		expect(c.boxes.b510).toBe((c.boxes.b475 ?? 0) + gbp(1_687.5));
	});

	it("leaves a repayment after nine months for a later claim unless the relief is due now", () => {
		const loans = (reliefDueNow: boolean): LoansToParticipatorsInput => ({
			loans: [
				{
					participator: "D",
					date: "2024-06-01",
					amount: gbp(10_000),
					repayments: [
						{
							date: "2026-01-15",
							amount: gbp(10_000),
							kind: "repaid",
							reliefDueNow,
						},
					],
				},
			],
		});
		const period = { start: "2024-04-01", end: "2025-03-31" };
		expect(run(period, loans(false)).result.taxPayable).toBe(gbp(3_375));
		const now = run(period, loans(true)).result;
		expect(now.reliefLaterDue).toBe(gbp(3_375));
		expect(now.taxPayable).toBe(0);
	});
});

describe("CTM61630: the 30-day rule (s464ZA(1))", () => {
	const period = { start: "2025-04-01", end: "2026-03-31" };

	it("example 1: GBP 6,000 repaid two days before the end, GBP 6,000 lent again: GBP 6,000 stays chargeable", () => {
		const { result } = run(period, {
			loans: [
				{
					participator: "P",
					date: "2025-06-01",
					amount: gbp(6_000),
					repayments: [
						{ date: "2026-03-29", amount: gbp(6_000), kind: "repaid" },
					],
				},
			],
			laterAdvances: [
				{ participator: "P", date: "2026-04-03", amount: gbp(6_000) },
			],
		});
		expect(result.totalLoans).toBe(gbp(6_000));
	});

	it("example 2: GBP 10,000 repaid: GBP 6,000 matched, GBP 2,000 left chargeable", () => {
		const { result } = run(period, {
			loans: [
				{
					participator: "P",
					date: "2025-06-01",
					amount: gbp(6_000),
					repayments: [
						{ date: "2026-03-29", amount: gbp(10_000), kind: "repaid" },
					],
				},
			],
			laterAdvances: [
				{ participator: "P", date: "2026-04-03", amount: gbp(6_000) },
			],
		});
		// 6,000 - (10,000 - 6,000) = 2,000
		expect(result.totalLoans).toBe(gbp(2_000));
	});

	it("example 3: GBP 2.5m repaid within nine months, GBP 300,000 lent within 30 days: relief on GBP 2.2m only", () => {
		// The manual's period ends 30 April 2015; replayed eleven years later.
		const { result } = run(
			{ start: "2025-05-01", end: "2026-04-30" },
			{
				loans: [
					{
						participator: "P",
						date: "2025-06-01",
						amount: gbp(2_500_000),
						repayments: [
							{
								date: "2027-01-27",
								amount: gbp(2_500_000),
								kind: "repaid",
							},
						],
					},
				],
				laterAdvances: [
					{ participator: "P", date: "2027-01-11", amount: gbp(50_000) },
					{ participator: "P", date: "2027-01-29", amount: gbp(100_000) },
					{ participator: "P", date: "2027-02-25", amount: gbp(150_000) },
				],
			},
		);
		expect(result.reliefEarlier.reduce((s, r) => s + r.repaid, 0)).toBe(
			gbp(2_200_000),
		);
		expect(result.taxPayable).toBe(gbp(300_000 * 0.3375));
	});

	it("refuses when replacement arrangements are declared (s464ZA(3))", () => {
		const { refusals } = run(period, { loans: [], replacementArrangements: true });
		expect(refusals.map((r) => r.code)).toEqual(["loan-to-participator-rebooking"]);
	});
});

describe("HMRC's service and the 35.75% rate (CT600A rules SA014.0, SA043.0, SA076.0)", () => {
	// HMRC's online service and its CT business rules (RIM artefacts v1.994)
	// accept only 33.75% until 6 April 2027; HMRC asks for returns to be filed
	// at 33.75% and amended after that date ("Changes and issues affecting the
	// Corporation Tax online service", gov.uk, loans to participators).
	const period = { start: "2026-01-01", end: "2026-12-31" };
	const loans = (returnDate?: string): LoansToParticipatorsInput => ({
		loans: [
			{ participator: "A", date: "2026-02-01", amount: gbp(10_000) },
			{
				participator: "B",
				date: "2026-06-01",
				amount: gbp(20_000),
				repayments: [
					{ date: "2027-03-01", amount: gbp(8_000), kind: "repaid" },
				],
			},
		],
		...(returnDate ? { returnDate } : {}),
	});

	it("files A20 and A45 on the totals at 33.75% before the update, with the law's figures for the amendment", () => {
		const { result } = run(period, loans("2027-03-15"));
		// A20 = 30,000 x 33.75%; A45 = 8,000 x 33.75%.
		expect(result.taxChargeable).toBe(gbp(10_125));
		expect(result.reliefEarlierDue).toBe(gbp(2_700));
		expect(result.taxPayable).toBe(gbp(7_425));
		// In law: 10,000 x 33.75% + 20,000 x 35.75% = 10,525; relief 8,000 x 35.75% = 2,860.
		expect(result.legalRate).toEqual({
			taxChargeable: gbp(10_525),
			reliefEarlierDue: gbp(2_860),
			reliefLaterDue: 0,
			taxPayable: gbp(7_665),
			amendAfter: "2027-04-06",
		});
	});

	it("treats a return with no return date as made before the update", () => {
		expect(run(period, loans()).result.taxChargeable).toBe(gbp(10_125));
	});

	it("files at the rate in law once HMRC's service is updated", () => {
		const { result } = run(period, loans("2027-04-06"));
		expect(result.taxChargeable).toBe(gbp(10_525));
		expect(result.legalRate).toBeUndefined();
	});

	it("leaves loans before 6 April 2026 alone", () => {
		const { result } = run(
			{ start: "2025-04-01", end: "2026-03-31" },
			{ loans: [{ participator: "A", date: "2025-05-01", amount: gbp(1_000) }] },
		);
		expect(result.taxChargeable).toBe(gbp(337.5));
		expect(result.legalRate).toBeUndefined();
		expect(s455FilingRate(3575, undefined)).toBe(3375);
	});
});
