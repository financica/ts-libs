/**
 * Short-life assets (CAA 2001 s83-s86; CA23610-CA23660): the AIA and full
 * expensing as for any main rate plant, the single asset pool, balancing
 * adjustments on disposal and the transfer to the main pool at the cut-off.
 * Figures follow the Capital Allowances Manual examples (CA23640: Alice's
 * glasses, Jackson's computer).
 */
import { describe, expect, it } from "vitest";
import {
	computeCapitalAllowances,
	computePeriodOfAccount,
	shortLifeAssetCutOff,
} from "../src/index.js";
import type {
	AssetAddition,
	CapitalAllowancesInput,
	CapitalAllowancesResult,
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

/** The pools a result carries into the next period, as `computePeriodOfAccount` does. */
const carry = (r: CapitalAllowancesResult) =>
	r.singleAssetPools
		.filter((p) => p.status === "open")
		.map((p) => ({
			id: p.id,
			kind: "short-life-asset" as const,
			writtenDownValue: p.carriedForward,
			cutOff: p.cutOff,
		}));

const glasses = (extra: Partial<AssetAddition> = {}): AssetAddition => ({
	id: "glasses",
	kind: "plant-and-machinery",
	date: "2023-09-01",
	cost: gbp(1_200),
	newAndUnused: false,
	shortLifeAsset: true,
	...extra,
});

// CA23640 example, years ended 30 June 2010 to 2013, moved to 2024 to 2027 so
// that the writing down rates are those the engine applies (18%, the 17.01%
// hybrid, 14%). The glasses are second-hand here so that full expensing
// (which did not exist in 2010) does not relieve them.
const years: Period[] = [
	{ start: "2023-07-01", end: "2024-06-30" },
	{ start: "2024-07-01", end: "2025-06-30" },
	{ start: "2025-07-01", end: "2026-06-30" },
	{ start: "2026-07-01", end: "2027-06-30" },
];

function aliceLife(aia: number | undefined, proceeds: number) {
	const results: CapitalAllowancesResult[] = [];
	let carried: ReturnType<typeof carry> = [];
	years.forEach((period, i) => {
		const input: CapitalAllowancesInput =
			i === 0
				? {
						additions: [glasses()],
						...(aia === undefined
							? {}
							: { annualInvestmentAllowanceAllocated: aia }),
					}
				: {
						singleAssetPools: carried,
						...(i === 3
							? {
									disposals: [
										{
											id: "broken",
											date: "2027-03-01",
											proceeds,
											originalCost: gbp(1_200),
											pool: "single-asset",
											singleAssetPoolId: "glasses",
										},
									],
								}
							: {}),
					};
		const { result, refusals } = run(period, input);
		expect(refusals).toEqual([]);
		results.push(result);
		carried = carry(result);
	});
	return results;
}

describe("CA23640: Alice's glasses (short-life asset pool)", () => {
	it("with the AIA used elsewhere: GBP 1,200 pooled alone, WDAs, then a balancing allowance of what is left when the glasses are gone", () => {
		const [y1, y2, y3, y4] = aliceLife(0, 0);
		if (!y1 || !y2 || !y3 || !y4) throw new Error("four years");
		expect(y1.aia).toBe(0);
		expect(y1.singleAssetPools).toEqual([
			expect.objectContaining({
				id: "glasses",
				additions: gbp(1_200),
				allowance: gbp(216),
				carriedForward: gbp(984),
				cutOff: "2032-06-30",
				status: "open",
			}),
		]);
		// No other expenditure goes into the pool, and the main pool is untouched.
		expect(y1.mainPool.additions).toBe(0);
		expect(y2.singleAssetPools[0]?.allowance).toBe(gbp(177.12));
		// 17.01% hybrid rate for the year straddling 1 April 2026 (CA23222).
		expect(y3.mainRateBasisPoints).toBe(1701);
		expect(y3.singleAssetPools[0]?.allowance).toBe(gbp(137.25));
		// Nothing received for the remains: balancing allowance of the balance (s55(2)).
		expect(y4.singleAssetPools[0]).toEqual(
			expect.objectContaining({
				broughtForward: gbp(669.63),
				allowance: gbp(669.63),
				carriedForward: 0,
				status: "final",
			}),
		);
		expect(carry(y4)).toEqual([]);
		const relief = [y1, y2, y3, y4].reduce(
			(t, r) => t + r.totalAllowances - r.totalBalancingCharges,
			0,
		);
		expect(relief).toBe(gbp(1_200));
	});

	it("GBP 50 for broken glass is the pool's disposal value: total relief GBP 1,150", () => {
		const results = aliceLife(0, gbp(50));
		expect(results[3]?.singleAssetPools[0]?.allowance).toBe(gbp(619.63));
		const relief = results.reduce(
			(t, r) => t + r.totalAllowances - r.totalBalancingCharges,
			0,
		);
		expect(relief).toBe(gbp(1_150));
	});

	it("with the AIA available: GBP 1,200 AIA, the pool starts at nil and lives on, and the GBP 50 is a balancing charge", () => {
		const [y1, , , y4] = aliceLife(undefined, gbp(50));
		expect(y1?.aia).toBe(gbp(1_200));
		expect(y1?.allocations).toEqual([
			{
				id: "glasses",
				aia: gbp(1_200),
				firstYearAllowance: 0,
				toPool: "single-asset",
				pooled: 0,
			},
		]);
		expect(y1?.singleAssetPools).toEqual([
			expect.objectContaining({
				additions: 0,
				carriedForward: 0,
				status: "open",
			}),
		]);
		// s55(3): disposal value above the nil pool is a balancing charge.
		expect(y4?.singleAssetPools[0]).toEqual(
			expect.objectContaining({
				broughtForward: 0,
				disposals: gbp(50),
				allowance: 0,
				balancingCharge: gbp(50),
				status: "final",
			}),
		);
		expect(y4?.totalBalancingCharges).toBe(gbp(50));
	});

	it("part AIA (CA23085, partial claims): the rest is pooled in the same period (s58(4A))", () => {
		const { result } = run(years[0] as Period, {
			additions: [glasses()],
			annualInvestmentAllowanceAllocated: gbp(500),
		});
		expect(result.aia).toBe(gbp(500));
		expect(result.singleAssetPools[0]).toEqual(
			expect.objectContaining({
				additions: gbp(700),
				allowance: gbp(126),
				carriedForward: gbp(574),
			}),
		);
		expect(result.totalAllowances).toBe(gbp(626));
	});
});

describe("short-life assets and the other allowances", () => {
	it("new plant gets full expensing like any main rate plant (s45S, s46): not pooled, and the AIA is left for the rest", () => {
		const { result, refusals } = run(
			{ start: "2025-04-01", end: "2026-03-31" },
			{
				additions: [
					glasses({ date: "2025-09-01", newAndUnused: true }),
					{
						id: "van",
						kind: "plant-and-machinery",
						date: "2025-09-01",
						cost: gbp(9_000),
						newAndUnused: false,
					},
				],
			},
		);
		expect(refusals).toEqual([]);
		expect(result.fullExpensing).toBe(gbp(1_200));
		expect(result.aia).toBe(gbp(9_000));
		expect(result.singleAssetPools).toEqual([]);
		expect(result.allocations.find((a) => a.id === "glasses")).toEqual(
			expect.objectContaining({
				firstYearAllowanceKind: "full-expensing",
				toPool: "none",
			}),
		);
	});

	it("the AIA goes to special rate without an FYA, then main pool plant, then short-life assets, then 50% FYA expenditure (CA23084, CA22360)", () => {
		const second = { newAndUnused: false, date: "2025-09-01" } as const;
		const { result } = run(
			{ start: "2025-04-01", end: "2026-03-31" },
			{
				annualInvestmentAllowanceAllocated: gbp(1_000),
				additions: [
					{ id: "lift", kind: "integral-feature", cost: gbp(300), ...second },
					{
						id: "sla",
						kind: "plant-and-machinery",
						cost: gbp(600),
						shortLifeAsset: true,
						...second,
					},
					{
						id: "desk",
						kind: "plant-and-machinery",
						cost: gbp(400),
						...second,
					},
					{
						id: "aircon",
						kind: "integral-feature",
						cost: gbp(500),
						date: "2025-09-01",
						newAndUnused: true,
					},
				],
			},
		);
		const aia = Object.fromEntries(result.allocations.map((a) => [a.id, a.aia]));
		expect(aia).toEqual({
			lift: gbp(300),
			desk: gbp(400),
			sla: gbp(300),
			aircon: 0,
		});
		expect(result.singleAssetPools[0]?.additions).toBe(gbp(300));
	});

	it.each([
		["a car", { kind: "car", co2GramsPerKm: 40 }],
		["special rate expenditure", { kind: "integral-feature" }],
	] as const)("refuses the election for %s (s84)", (_, extra) => {
		const { refusals } = run(
			{ start: "2025-04-01", end: "2026-03-31" },
			{ additions: [glasses({ date: "2025-09-01", ...extra })] },
		);
		expect(refusals.map((r) => r.code)).toEqual(["short-life-asset-ruled-out"]);
	});
});

describe("CA23640: the cut-off (CAA 2001 s86)", () => {
	it("Jackson's computer of the period ended 31 July 2012 has its cut-off on 31 July 2020; before 1 April 2011, four years", () => {
		expect(shortLifeAssetCutOff("2012-07-31", "2012-03-01")).toBe("2020-07-31");
		expect(shortLifeAssetCutOff("2011-03-31", "2010-06-01")).toBe("2015-03-31");
	});

	const pool = {
		id: "computer",
		kind: "short-life-asset",
		writtenDownValue: gbp(500),
		cutOff: "2020-07-31",
	} as const;
	const sold = {
		id: "sold",
		date: "2020-09-01",
		proceeds: gbp(100),
		originalCost: gbp(2_000),
		pool: "single-asset",
		singleAssetPoolId: "computer",
	} as const;

	it("a period ending on the cut-off still has the pool, and a disposal in it is a balancing adjustment (s86(4))", () => {
		const { result } = run(
			{ start: "2019-08-01", end: "2020-07-31" },
			{ singleAssetPools: [pool], disposals: [{ ...sold, date: "2020-07-01" }] },
		);
		expect(result.shortLifeAssetTransfers).toEqual([]);
		expect(result.singleAssetPools[0]).toEqual(
			expect.objectContaining({ allowance: gbp(400), status: "final" }),
		);
	});

	it("still owned at the cut-off: the balance joins the main pool for the next period and the asset's disposal goes there too", () => {
		const { result } = run(
			{ start: "2020-08-01", end: "2021-07-31" },
			{
				mainPoolBroughtForward: gbp(10_000),
				singleAssetPools: [pool],
				disposals: [sold],
			},
		);
		expect(result.singleAssetPools).toEqual([]);
		expect(result.shortLifeAssetTransfers).toEqual([
			{ id: "computer", cutOff: "2020-07-31", amount: gbp(500) },
		]);
		expect(result.mainPool).toEqual(
			expect.objectContaining({
				broughtForward: gbp(10_000),
				additions: gbp(500),
				disposals: gbp(100),
				// 18% of GBP 10,400.
				allowance: gbp(1_872),
			}),
		);
	});
});

describe("short-life assets in the return", () => {
	it("AIA on a short-life asset is in box 690 and with the other allowances in box 725, not in the main pool box 705", () => {
		const c = computed(
			trading("2025-04-01", "2026-03-31", 100_000, {
				capitalAllowances: {
					additions: [
						glasses({ date: "2025-09-01" }),
						{
							id: "van",
							kind: "plant-and-machinery",
							date: "2025-09-01",
							cost: gbp(9_000),
							newAndUnused: false,
						},
					],
				},
			}),
		);
		expect(c.boxes.b690).toBe(gbp(10_200));
		expect(c.boxes.b705).toBe(gbp(9_000));
		expect(c.boxes.b725).toBe(gbp(1_200));
		expect(c.boxes.b775).toBe(gbp(10_200));
	});

	it("computePeriodOfAccount carries a nil pool into the next accounting period, where its disposal is a balancing charge", () => {
		const { periods } = computePeriodOfAccount({
			period: { start: "2025-01-01", end: "2026-06-30" },
			accountingProfitBeforeTax: gbp(150_000),
			associatedCompanies: 0,
			capitalAllowances: {
				additions: [glasses({ date: "2025-03-01" })],
				disposals: [
					{
						id: "broken",
						date: "2026-03-01",
						proceeds: gbp(80),
						originalCost: gbp(1_200),
						pool: "single-asset",
						singleAssetPoolId: "glasses",
					},
				],
			},
		});
		const [first, second] = periods.map((p) => p.result);
		if (first?.status !== "computed" || second?.status !== "computed")
			throw new Error("refused");
		expect(first.capitalAllowances.aia).toBe(gbp(1_200));
		expect(periods[1]?.input.capitalAllowances?.singleAssetPools).toEqual([
			{
				id: "glasses",
				kind: "short-life-asset",
				writtenDownValue: 0,
				cutOff: "2033-12-31",
			},
		]);
		expect(second.capitalAllowances.singleAssetPools[0]?.balancingCharge).toBe(
			gbp(80),
		);
		expect(second.boxes.b730).toBe(gbp(80));
	});
});
