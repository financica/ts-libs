/**
 * Plant and machinery allowances, checked against HMRC's own figures: the CT600
 * "Annual Investment Allowance - Appendix C" (v4.2a) examples, the Capital
 * Allowances Manual worked examples, and the gov.uk guidance on short periods.
 */
import { describe, expect, it } from "vitest";
import {
	aiaLimit,
	computeCapitalAllowances,
	mainRateBasisPoints,
} from "../src/index.js";
import type {
	AssetAddition,
	CapitalAllowancesInput,
	Period,
	Refusal,
	TraceEntry,
} from "../src/index.js";
import { computed, gbp, trading } from "./engine-helpers.js";

const run = (period: Period, input: CapitalAllowancesInput) => {
	const refusals: Refusal[] = [];
	const trace: TraceEntry[] = [];
	const result = computeCapitalAllowances(period, input, refusals, trace);
	return { result, refusals };
};

describe("AIA limit (CT600 Appendix C v4.2a section 3)", () => {
	it.each([
		// Example 1: daily 426,577, monthly 425,000: the higher applies to whole months.
		["2015-04-01", "2016-03-31", 426_577],
		// Example 2: daily 343,015, monthly 341,667.
		["2015-06-01", "2016-03-31", 343_015],
		// Example 3: daily 397,261, monthly 400,000.
		["2018-04-01", "2019-03-31", 400_000],
		// Example 4: daily 363,837, monthly 366,667.
		["2018-06-01", "2019-03-31", 366_667],
	])("%s to %s", (start, end, pounds) => {
		expect(aiaLimit({ start, end })).toBe(gbp(pounds));
	});

	it("CA23085: a 6-month first period from 1 January 2023 gets GBP 500,000", () => {
		expect(aiaLimit({ start: "2023-01-01", end: "2023-06-30" })).toBe(gbp(500_000));
	});

	it("CA23085: Ryan Ltd, 1 October 2018 to 30 September 2019, GBP 800,000", () => {
		expect(aiaLimit({ start: "2018-10-01", end: "2019-09-30" })).toBe(gbp(800_000));
	});

	it("is the full GBP 1m for a 12-month period of 366 days", () => {
		expect(aiaLimit({ start: "2023-04-01", end: "2024-03-31" })).toBe(
			gbp(1_000_000),
		);
	});
});

describe("main rate writing down allowance", () => {
	it("CA23222: hybrid rate 14.99% for 1 January to 31 December 2026, WDA GBP 1,499 on GBP 10,000", () => {
		const period = { start: "2026-01-01", end: "2026-12-31" };
		expect(mainRateBasisPoints(period)).toBe(1499);
		const { result } = run(period, { mainPoolBroughtForward: gbp(10_000) });
		expect(result.mainPool.allowance).toBe(gbp(1_499));
	});

	it("is 18% before 1 April 2026 and 14% for periods beginning on or after it (FA 2026 s28)", () => {
		expect(mainRateBasisPoints({ start: "2025-01-01", end: "2025-12-31" })).toBe(
			1800,
		);
		expect(mainRateBasisPoints({ start: "2026-04-01", end: "2027-03-31" })).toBe(
			1400,
		);
	});

	it("CA23230: pool GBP 12,000 + 8,000 - AIA 8,000 - disposal 3,000, WDA GBP 1,260, carried forward GBP 7,740", () => {
		// The example is a partnership (no full expensing): the computers are
		// marked second-hand so that the AIA, not full expensing, relieves them.
		const { result } = run(
			{ start: "2027-01-01", end: "2027-12-31" },
			{
				mainPoolBroughtForward: gbp(12_000),
				additions: [
					{
						id: "computers",
						kind: "plant-and-machinery",
						date: "2027-05-01",
						cost: gbp(8_000),
						newAndUnused: false,
					},
				],
				disposals: [
					{
						id: "old",
						date: "2027-05-01",
						proceeds: gbp(3_000),
						originalCost: gbp(5_000),
						pool: "main",
					},
				],
			},
		);
		expect(result.aia).toBe(gbp(8_000));
		expect(result.mainPool.allowance).toBe(gbp(1_260));
		expect(result.mainPool.carriedForward).toBe(gbp(7_740));
		expect(result.totalAllowances).toBe(gbp(9_260));
	});

	it("gov.uk short-period guidance: 187 days, pool GBP 2,000 at 14% gives GBP 143.45", () => {
		const { result } = run(
			{ start: "2026-04-01", end: "2026-10-04" },
			{ mainPoolBroughtForward: gbp(2_000) },
		);
		expect(result.mainPool.allowance).toBe(gbp(143.45));
	});
});

describe("CA23225: small pools", () => {
	it("GBP 1,100 gets the 14% WDA of GBP 154; the GBP 946 left is a small pool next period", () => {
		const first = run(
			{ start: "2026-04-01", end: "2027-03-31" },
			{ mainPoolBroughtForward: gbp(1_100) },
		).result;
		expect(first.mainPool.allowance).toBe(gbp(154));
		expect(first.mainPool.carriedForward).toBe(gbp(946));
		const next = run(
			{ start: "2027-04-01", end: "2028-03-31" },
			{ mainPoolBroughtForward: first.mainPool.carriedForward },
		).result;
		expect(next.mainPool.allowance).toBe(gbp(946));
		expect(next.mainPool.carriedForward).toBe(0);
	});
});

describe("CA23086: disposal proceeds with no pool left", () => {
	it("Beautiful Cosmetics Ltd: AIA GBP 100,000 and a GBP 25,000 balancing charge", () => {
		const { result } = run(
			{ start: "2025-01-01", end: "2025-12-31" },
			{
				additions: [
					{
						id: "lipstick",
						kind: "plant-and-machinery",
						date: "2025-03-01",
						cost: gbp(100_000),
						newAndUnused: false,
					},
				],
				disposals: [
					{
						id: "old",
						date: "2025-03-01",
						proceeds: gbp(25_000),
						originalCost: gbp(60_000),
						pool: "main",
					},
				],
			},
		);
		expect(result.aia).toBe(gbp(100_000));
		expect(result.mainPool.balancingCharge).toBe(gbp(25_000));
		expect(result.mainPool.carriedForward).toBe(0);
	});
});

describe("full expensing and the 50% special rate allowance", () => {
	it("CA23085: Icarus Airways, GBP 4m long-life asset: AIA GBP 1m, 50% FYA GBP 1.5m, GBP 1.5m pooled next year", () => {
		const { result } = run(
			{ start: "2023-01-01", end: "2023-12-31" },
			{
				additions: [
					{
						id: "aeroplane",
						kind: "long-life-asset",
						date: "2023-06-01",
						cost: gbp(4_000_000),
						newAndUnused: true,
					},
				],
			},
		);
		expect(result.aia).toBe(gbp(1_000_000));
		expect(result.specialRateFya).toBe(gbp(1_500_000));
		expect(result.specialRateFyaBalanceCarriedForward).toBe(gbp(1_500_000));
		expect(result.specialRatePool.allowance).toBe(0);
	});

	it("CA23174AB: GBP 25m full expensing; GBP 10m heating at 50%, the other GBP 5m pooled the year after", () => {
		const y2024 = run(
			{ start: "2024-01-01", end: "2024-12-31" },
			{
				annualInvestmentAllowanceAllocated: 0,
				additions: [
					{
						id: "plant",
						kind: "plant-and-machinery",
						date: "2024-01-06",
						cost: gbp(25_000_000),
						newAndUnused: true,
					},
				],
			},
		).result;
		expect(y2024.fullExpensing).toBe(gbp(25_000_000));
		const y2025 = run(
			{ start: "2025-01-01", end: "2025-12-31" },
			{
				annualInvestmentAllowanceAllocated: 0,
				additions: [
					{
						id: "heating",
						kind: "integral-feature",
						date: "2025-04-24",
						cost: gbp(10_000_000),
						newAndUnused: true,
					},
				],
			},
		).result;
		expect(y2025.specialRateFya).toBe(gbp(5_000_000));
		expect(y2025.specialRateFyaBalanceCarriedForward).toBe(gbp(5_000_000));
		const y2026 = run(
			{ start: "2026-01-01", end: "2026-12-31" },
			{
				specialRateFyaBalanceBroughtForward:
					y2025.specialRateFyaBalanceCarriedForward,
			},
		).result;
		expect(y2026.specialRatePool.additions).toBe(gbp(5_000_000));
		expect(y2026.specialRatePool.allowance).toBe(gbp(300_000));
	});

	it("CA23174AD example 1: full expensing on the whole GBP 10m, sold for GBP 4m: GBP 4m charge, nothing to the pool", () => {
		const { result } = run(
			{ start: "2028-01-01", end: "2028-12-31" },
			{
				disposals: [
					{
						id: "machine",
						date: "2028-09-30",
						proceeds: gbp(4_000_000),
						originalCost: gbp(10_000_000),
						pool: "full-expensing",
					},
				],
			},
		);
		expect(result.firstYearAllowanceBalancingCharges.fullExpensing).toBe(
			gbp(4_000_000),
		);
		expect(result.mainPool.disposals).toBe(0);
	});

	it("CA23174AD example 2: full expensing on GBP 6m of GBP 10m, sold for GBP 4m: GBP 2.4m charge, GBP 1.6m to the main pool", () => {
		const { result } = run(
			{ start: "2030-01-01", end: "2030-12-31" },
			{
				mainPoolBroughtForward: gbp(4_000_000),
				disposals: [
					{
						id: "plant",
						date: "2030-11-12",
						proceeds: gbp(4_000_000),
						originalCost: gbp(10_000_000),
						pool: "full-expensing",
						firstYearAllowanceClaimedOn: gbp(6_000_000),
					},
				],
			},
		);
		expect(result.firstYearAllowanceBalancingCharges.fullExpensing).toBe(
			gbp(2_400_000),
		);
		expect(result.mainPool.disposals).toBe(gbp(1_600_000));
	});

	it("CA23174AE: 50% FYA disposals, relevant proportions 0.5 and 0.3", () => {
		const one = run(
			{ start: "2025-01-01", end: "2025-12-31" },
			{
				specialRatePoolBroughtForward: gbp(10_000_000),
				disposals: [
					{
						id: "ship",
						date: "2025-06-01",
						proceeds: gbp(16_000_000),
						originalCost: gbp(20_000_000),
						pool: "special-rate-fya",
					},
				],
			},
		).result;
		expect(one.firstYearAllowanceBalancingCharges.specialRateFya).toBe(
			gbp(8_000_000),
		);
		expect(one.specialRatePool.disposals).toBe(gbp(8_000_000));
		const two = run(
			{ start: "2031-01-01", end: "2031-12-31" },
			{
				specialRatePoolBroughtForward: gbp(20_000_000),
				disposals: [
					{
						id: "larger-ship",
						date: "2031-01-28",
						proceeds: gbp(10_000_000),
						originalCost: gbp(40_000_000),
						pool: "special-rate-fya",
						firstYearAllowanceClaimedOn: gbp(24_000_000),
					},
				],
			},
		).result;
		expect(two.firstYearAllowanceBalancingCharges.specialRateFya).toBe(
			gbp(3_000_000),
		);
		expect(two.specialRatePool.disposals).toBe(gbp(7_000_000));
	});
});

const van = (over: Partial<AssetAddition> = {}): AssetAddition => ({
	id: "vans",
	kind: "plant-and-machinery",
	date: "2026-03-01",
	cost: gbp(2_000_000),
	newAndUnused: true,
	...over,
});

describe("the 40% main rate first-year allowance (CAA 2001 s45U; FA 2026 s29)", () => {
	const period = { start: "2026-01-01", end: "2026-12-31" };

	it("CA23195D example 1: Green and Gold Van Leasing Ltd's GBP 2m of vans for UK leasing (FYA GBP 800k) is refused, citing s45U", () => {
		const { result, refusals } = run(period, {
			annualInvestmentAllowanceAllocated: 0,
			additions: [van({ forLeasing: true })],
		});
		expect(refusals).toHaveLength(1);
		expect(refusals[0]?.code).toBe("leased-asset");
		expect(refusals[0]?.citation).toContain("s45U");
		expect(refusals[0]?.citation).toContain("CA23195B");
		expect(result.totalAllowances).toBe(0);
	});

	it("leasing before 1 January 2026 cites only the full expensing exclusion", () => {
		const { refusals } = run(
			{ start: "2025-01-01", end: "2025-12-31" },
			{ additions: [van({ date: "2025-12-31", forLeasing: true })] },
		);
		expect(refusals[0]?.code).toBe("leased-asset");
		expect(refusals[0]?.citation).not.toContain("s45U");
	});

	it("the same vans kept for the company's own trade get full expensing at 100%, not 40% (s45S, CA23195A)", () => {
		const { result, refusals } = run(period, {
			annualInvestmentAllowanceAllocated: 0,
			additions: [van()],
		});
		expect(refusals).toEqual([]);
		expect(result.fullExpensing).toBe(gbp(2_000_000));
		expect(result.allocations[0]?.firstYearAllowanceKind).toBe("full-expensing");
		expect(result.mainPool.additions).toBe(0);
		expect(result.totalAllowances).toBe(gbp(2_000_000));
	});

	it("second-hand plant and new cars get neither allowance (s45U(c), s46(2) general exclusion 3)", () => {
		const { result } = run(period, {
			annualInvestmentAllowanceAllocated: 0,
			additions: [
				van({ id: "used", newAndUnused: false }),
				{
					id: "car",
					kind: "car",
					date: "2026-03-01",
					cost: gbp(30_000),
					newAndUnused: true,
					co2GramsPerKm: 40,
				},
			],
		});
		expect(result.fullExpensing).toBe(0);
		expect(result.allocations.map((a) => a.firstYearAllowance)).toEqual([0, 0]);
		expect(result.mainPool.additions).toBe(gbp(2_030_000));
	});
});

describe("cars (CAA 2001 s104AA, s45D, s38B)", () => {
	const period = { start: "2025-04-01", end: "2026-03-31" };
	const car = (id: string, co2: number, newAndUnused = true) => ({
		id,
		kind: "car" as const,
		date: "2025-06-01",
		cost: gbp(30_000),
		newAndUnused,
		co2GramsPerKm: co2,
	});

	it("pools by emissions and gives no AIA or full expensing", () => {
		const { result } = run(period, {
			additions: [
				car("ze", 0),
				car("low", 50),
				car("high", 51),
				car("used-ze", 0, false),
			],
		});
		expect(result.zeroEmissionCarFya).toBe(gbp(30_000));
		expect(result.aia).toBe(0);
		expect(result.fullExpensing).toBe(0);
		expect(result.mainPool.additions).toBe(gbp(60_000));
		expect(result.specialRatePool.additions).toBe(gbp(30_000));
	});

	it("refuses a car without its emissions", () => {
		const { refusals } = run(period, {
			additions: [
				{
					id: "x",
					kind: "car",
					date: "2025-06-01",
					cost: gbp(1),
					newAndUnused: true,
				},
			],
		});
		expect(refusals.map((r) => r.code)).toEqual(["unsupported-car-emissions"]);
	});
});

describe("allowances flow into the CT600", () => {
	it("reports AIA in box 690 and inside the pool box, full expensing in 688, expenditure in 760 and 775", () => {
		const c = computed(
			trading("2025-04-01", "2026-03-31", 200_000, {
				capitalAllowances: {
					additions: [
						{
							id: "van",
							kind: "plant-and-machinery",
							date: "2025-05-01",
							cost: gbp(20_000),
							newAndUnused: false,
						},
						{
							id: "lathe",
							kind: "plant-and-machinery",
							date: "2025-05-01",
							cost: gbp(50_000),
							newAndUnused: true,
						},
					],
				},
			}),
		);
		expect(c.boxes.b690).toBe(gbp(20_000));
		expect(c.boxes.b705).toBe(gbp(20_000));
		expect(c.boxes.b688).toBe(gbp(50_000));
		expect(c.boxes.b760).toBe(gbp(50_000));
		expect(c.boxes.b775).toBe(gbp(20_000));
		expect(c.boxes.b155).toBe(gbp(130_000));
	});
});
