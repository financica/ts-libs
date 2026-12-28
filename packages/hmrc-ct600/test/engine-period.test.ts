/** Long periods of account, refusals, and payment dates. */
import { describe, expect, it } from "vitest";
import {
	accountingPeriodsOf,
	computeCorporationTax,
	computePeriodOfAccount,
} from "../src/index.js";
import { computed, gbp, trading } from "./engine-helpers.js";

describe("periods of account over 12 months (CTA 2009 s10(1)(a))", () => {
	it("CA11510: a 27-month account splits into 12, 12 and 3 months", () => {
		expect(accountingPeriodsOf({ start: "2017-01-01", end: "2019-03-31" })).toEqual(
			[
				{ start: "2017-01-01", end: "2017-12-31" },
				{ start: "2018-01-01", end: "2018-12-31" },
				{ start: "2019-01-01", end: "2019-03-31" },
			],
		);
	});

	it("time-apportions the adjusted profit, keeps capital allowances per period, and carries pools forward", () => {
		const { periods, apportionment } = computePeriodOfAccount({
			period: { start: "2024-04-01", end: "2025-09-30" },
			accountingProfitBeforeTax: gbp(183_000),
			addBacks: [{ kind: "depreciation", amount: gbp(18_300) }],
			associatedCompanies: 0,
			capitalAllowances: {
				mainPoolBroughtForward: gbp(10_000),
				additions: [
					{
						id: "van",
						kind: "plant-and-machinery",
						date: "2025-06-01",
						cost: gbp(5_000),
						newAndUnused: false,
					},
				],
			},
		});
		expect(periods.map((p) => p.input.period)).toEqual([
			{ start: "2024-04-01", end: "2025-03-31" },
			{ start: "2025-04-01", end: "2025-09-30" },
		]);
		// 365 + 183 days: 183,000 x 365/548 = 121,888.69.
		expect(
			apportionment.find((a) => a.id === "accountingProfitBeforeTax.period1")
				?.amount,
		).toBe(12_188_869);
		const [first, second] = periods.map((p) => p.result);
		if (first?.status !== "computed" || second?.status !== "computed")
			throw new Error("refused");
		expect(first.capitalAllowances.aia).toBe(0);
		expect(second.capitalAllowances.aia).toBe(gbp(5_000));
		expect(periods[1]?.input.capitalAllowances?.mainPoolBroughtForward).toBe(
			first.capitalAllowances.mainPool.carriedForward,
		);
		// Both returns are due 12 months after the end of the period of account.
		expect(first.payment.filingDeadline).toBe("2026-09-30");
		expect(second.payment.filingDeadline).toBe("2026-09-30");
		expect(first.payment.normalDueDate).toBe("2026-01-01");
	});
});

describe("refusals", () => {
	const codes = (input: Parameters<typeof computeCorporationTax>[0]) => {
		const r = computeCorporationTax(input);
		return r.status === "refused" ? r.refusals.map((x) => x.code) : [];
	};
	it("refuses periods over 12 months, before FY2023, and beyond enacted rates", () => {
		expect(codes(trading("2024-01-01", "2025-03-31", 1))).toContain(
			"period-longer-than-12-months",
		);
		expect(codes(trading("2022-01-01", "2022-12-31", 1))).toContain(
			"period-ends-before-fy2023",
		);
		expect(codes(trading("2027-06-01", "2028-05-31", 1))).toContain(
			"period-beyond-enacted-rates",
		);
	});
	it("refuses each declared out-of-scope feature", () => {
		expect(
			codes(
				trading("2024-04-01", "2025-03-31", 1, {
					outOfScope: ["group-relief", "research-and-development"],
				}),
			),
		).toEqual(["group-relief", "research-and-development"]);
	});
	it("refuses a property business loss and leased plant", () => {
		expect(
			codes(
				trading("2024-04-01", "2025-03-31", 1, {
					nonTradingIncome: { propertyBusinessProfit: -100 },
				}),
			),
		).toEqual(["property-business-loss"]);
		expect(
			codes(
				trading("2024-04-01", "2025-03-31", 1, {
					capitalAllowances: {
						additions: [
							{
								id: "x",
								kind: "plant-and-machinery",
								date: "2024-05-01",
								cost: 100,
								newAndUnused: true,
								forLeasing: true,
							},
						],
					},
				}),
			),
		).toEqual(["leased-asset"]);
	});
});

describe("payment (TMA 1970 s59D; SI 1998/3175)", () => {
	it("is due nine months and one day after the period end, month ends kept", () => {
		expect(
			computed(trading("2024-01-01", "2024-12-31", 1)).payment.normalDueDate,
		).toBe("2025-10-01");
		expect(
			computed(trading("2024-03-01", "2025-02-28", 1)).payment.normalDueDate,
		).toBe("2025-12-01");
	});
	it("flags large and very large companies and refuses to schedule instalments", () => {
		const large = computed(
			trading("2024-04-01", "2025-03-31", 2_000_000, {
				largeInPreviousPeriod: true,
			}),
		);
		expect(large.payment.instalments).toBe("large");
		expect(large.payment.instalmentRefusal?.code).toBe("quarterly-instalments");
		expect(large.boxes.b630).toBe(true);
		expect(
			computed(trading("2024-04-01", "2025-03-31", 2_000_000)).payment
				.instalments,
		).toBe("large-first-year-exempt");
		expect(
			computed(trading("2024-04-01", "2025-03-31", 25_000_000)).boxes.b631,
		).toBe(true);
	});
});
