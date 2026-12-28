/**
 * Plant and machinery capital allowances for one chargeable period (CAA 2001
 * Part 2), for a company's trade.
 *
 * The engine claims the maximum. It gives the annual investment allowance to
 * the expenditure that would otherwise get the least relief (special rate
 * expenditure without a first-year allowance, then main rate expenditure
 * without full expensing, then short-life assets, then special rate
 * expenditure that would get the 50% allowance), and never to expenditure
 * that full expensing relieves in full anyway (CAA 2001 s51A, allocation is
 * the company's choice: CA23084, CA22360). A short-life asset gets the same
 * relief this period as main pool plant, and more later (a balancing
 * allowance when it goes), so main pool plant takes the AIA first.
 *
 * Short-life assets (CAA 2001 s83-s86; CA23610-CA23660) get the AIA and full
 * expensing like any other main rate plant: neither s38B nor s46 excludes
 * them, and s84 only rules out the election for cars, special rate
 * expenditure, plant for leasing and the like. What the AIA leaves is
 * allocated to the asset's own pool in the same period (s58(4A), s86(1)),
 * so a pool fully covered by the AIA starts at nil and still gives a
 * balancing charge on disposal. Expenditure relieved by full expensing is
 * not pooled (s58(5)); its disposal is a s59A balancing charge of the whole
 * disposal value, the `full-expensing` disposal, so the election then
 * changes nothing. A pool still open after its cut-off moves to the main pool
 * (s86(2)).
 */
import { aiaLimit } from "./aia.js";
import { addDays, daysInclusive, endOfMonthsFrom } from "./dates.js";
import { clamp0, mulDiv, pence } from "./money.js";
import type {
	AssetAddition,
	CapitalAllowancesInput,
	CapitalAllowancesResult,
	IsoDate,
	Pence,
	Period,
	PoolResult,
	Refusal,
	ShortLifeAssetPoolResult,
	TraceEntry,
} from "./types.js";

/** Expenditure incurred on or after this date can get full expensing or the 50% allowance (CAA 2001 s45S(1)(a)). */
export const FULL_EXPENSING_FROM = "2023-04-01";
/**
 * Expenditure incurred on or after this date can get the 40% first-year
 * allowance for main rate plant and machinery (CAA 2001 s45U, s52(3) as
 * inserted by FA 2026 s29; CA23195A). Its conditions are those of full
 * expensing (s45S: unused and not second-hand, not special rate, no general
 * exclusion in s46, so no cars) without the company condition, and with the
 * leasing exclusion lifted for plant leased for use within the UK charge to
 * tax (s46(4B); CA23195B). A company's expenditure that qualifies for the 40%
 * allowance therefore also qualifies for full expensing at 100%, unless it is
 * for leasing: the engine claims full expensing, and refuses plant for leasing.
 * Budget 2026 announced 50% for expenditure from 1 January 2027 (policy paper
 * of 29 October 2026, Finance Bill 2026-27); not enacted, so not modelled.
 */
export const MAIN_RATE_FYA_FROM = "2026-01-01";
/** Last day of the 100% FYA for new zero-emission cars, for companies (CAA 2001 s45D(1B) as amended by FA 2026 s30; CA23153). */
export const ZERO_EMISSION_CAR_FYA_UNTIL = "2027-03-31";
/** A car above this many grams of CO2 per km goes to the special rate pool (CAA 2001 s104AA(4) as amended by FA 2021 s37). */
export const CAR_MAIN_POOL_MAX_CO2 = 50;
/**
 * Expenditure on a short-life asset incurred before this date has a
 * four-year cut-off, after it eight years (CAA 2001 s86(3), (3A) as
 * substituted by FA 2011 s12, for corporation tax; CA23640).
 */
export const SHORT_LIFE_ASSET_DESIGNATED_DAY = "2011-04-01";

/**
 * The relevant cut-off of a short-life asset (CAA 2001 s86(3)): the eighth
 * anniversary of the end of the chargeable period in which the expenditure
 * was first incurred, or the fourth when any of it was incurred before
 * 1 April 2011. CA23640 example: a computer bought in the period ended
 * 31 July 2012 has its cut-off on 31 July 2020. The anniversary of 29
 * February in a year that has none is taken as 28 February.
 */
export function shortLifeAssetCutOff(
	relevantPeriodEnd: IsoDate,
	firstExpenditureDate: IsoDate,
): IsoDate {
	const years = firstExpenditureDate < SHORT_LIFE_ASSET_DESIGNATED_DAY ? 4 : 8;
	const [y, m, d] = relevantPeriodEnd.split("-").map(Number) as [
		number,
		number,
		number,
	];
	const ty = y + years;
	const leap = (ty % 4 === 0 && ty % 100 !== 0) || ty % 400 === 0;
	const day = m === 2 && d === 29 && !leap ? 28 : d;
	return `${ty}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Small pool threshold (CAA 2001 s56A(2)), pounds. */
export const SMALL_POOL_LIMIT = 1000_00;

/**
 * Main rate writing down allowance: 18%, and 14% for chargeable periods
 * beginning on or after 1 April 2026 (CAA 2001 s56(1) as amended by FA 2026
 * s28). Budget 2026 proposes 12% from 1 April 2027; that is not enacted and
 * not applied here.
 */
export const MAIN_RATE_CHANGE = { date: "2026-04-01", before: 18, after: 14 } as const;
/** Special rate writing down allowance, basis points (CAA 2001 s104D(1)). */
export const SPECIAL_RATE_BASIS_POINTS = 600;

/**
 * The main rate for a chargeable period in basis points. A period that begins
 * before the change and ends on or after it takes the hybrid rate
 * 18 x BRD/CP + 14 x ARD/CP, in days, rounded up to two decimal places of a
 * percent (FA 2026 s28(3)-(6); CA23222).
 */
export function mainRateBasisPoints(period: Period): number {
	const { date, before, after } = MAIN_RATE_CHANGE;
	if (period.end < date) return before * 100;
	if (period.start >= date) return after * 100;
	const cp = daysInclusive(period.start, period.end);
	const brd = daysInclusive(period.start, addDays(date, -1));
	const ard = cp - brd;
	return mulDiv(before * brd + after * ard, 100, cp, "up");
}

const CITE = {
	aia: ["CAA 2001 s38A", "CAA 2001 s51A", "CA23080"],
	fullExpensing: ["CAA 2001 s45S", "CAA 2001 s52(3)", "CA23174AB"],
	specialRateFya: ["CAA 2001 s45S", "CAA 2001 s52(3)", "CA23174AB"],
	zeroEmissionCar: ["CAA 2001 s45D", "CA23153"],
	mainWda: [
		"CAA 2001 s55",
		"CAA 2001 s56(1)",
		"CAA 2001 s56(3)",
		"FA 2026 s28",
		"CA23220",
		"CA23222",
		"CA23230",
	],
	specialWda: ["CAA 2001 s104D", "CAA 2001 s56(3)", "CA23220"],
	smallPool: ["CAA 2001 s56A", "CA23225"],
	balancingCharge: ["CAA 2001 s56(6)", "CA23230"],
	fyaDisposal: ["CAA 2001 s59A", "CAA 2001 s59B", "CA23174AD", "CA23174AE"],
	disposalValue: ["CAA 2001 s61", "CAA 2001 s62"],
	singleAsset: ["CAA 2001 s54(3)", "CAA 2001 s86", "CA23260"],
	shortLifeAsset: [
		"CAA 2001 s58(4A)",
		"CAA 2001 s83",
		"CAA 2001 s86(1)",
		"CA23610",
		"CA23640",
	],
	shortLifeAssetCutOff: ["CAA 2001 s86(2)", "CAA 2001 s86(5)", "CA23640", "CA23270"],
	cars: ["CAA 2001 s38B", "CAA 2001 s46(2)", "CAA 2001 s104AA"],
} as const;

/** The fraction of a full year's writing down allowance for the period (CAA 2001 s56(3)): one for a 12-month period, else days / 365. */
export function yearFraction(period: Period): {
	numerator: number;
	denominator: number;
} {
	if (endOfMonthsFrom(period.start, 12) === period.end)
		return { numerator: 1, denominator: 1 };
	return { numerator: daysInclusive(period.start, period.end), denominator: 365 };
}

type Treatment =
	| {
			pool: "main";
			fya: "full-expensing" | "none";
			aiaEligible: boolean;
			alternativeRank: number;
	  }
	| {
			pool: "special-rate";
			fya: "special-rate-fya" | "none";
			aiaEligible: boolean;
			alternativeRank: number;
	  }
	| { pool: "zero-emission-car" }
	| { pool: "single-asset"; aiaEligible: true; alternativeRank: number };

function classify(a: AssetAddition, refusals: Refusal[]): Treatment | undefined {
	const fyaDate = a.date >= FULL_EXPENSING_FROM;
	if (a.shortLifeAsset && a.kind !== "plant-and-machinery") {
		// Cars (other than hire cars for disabled persons, not modelled) and
		// special rate expenditure cannot be short-life assets (s84 items 3, 4;
		// CA23620, CA22360): the election is invalid.
		refusals.push({
			code: "short-life-asset-ruled-out",
			citation: "CAA 2001 s84; CA23620",
			detail: { asset: a.id, kind: a.kind },
		});
		return undefined;
	}
	if (a.forLeasing) {
		// Plant for leasing is excluded from full expensing and the 50%
		// allowance (s46(2) general exclusion 6, subject to the background
		// plant exception in s46(4A)); from 1 January 2026 it can get the 40%
		// allowance when leased for use within the UK charge to tax (s45U,
		// s46(4B)-(4G)), which turns on the lessees' use. The engine decides
		// neither test.
		refusals.push({
			code: "leased-asset",
			citation:
				a.date >= MAIN_RATE_FYA_FROM
					? "CAA 2001 s46(2) general exclusion 6, s46(4A), s45U, s46(4B); CA23174AC, CA23195B"
					: "CAA 2001 s46(2) general exclusion 6, s46(4A); CA23174AC",
			detail: { asset: a.id },
		});
		return undefined;
	}
	if (a.kind === "car") {
		const co2 = a.co2GramsPerKm;
		if (co2 === null || co2 === undefined || !Number.isFinite(co2) || co2 < 0) {
			refusals.push({
				code: "unsupported-car-emissions",
				citation: "CAA 2001 s104AA, s268C",
				detail: { asset: a.id },
			});
			return undefined;
		}
		if (co2 === 0 && a.newAndUnused && a.date <= ZERO_EMISSION_CAR_FYA_UNTIL)
			return { pool: "zero-emission-car" };
		// Cars get neither AIA (s38B general exclusion 2) nor full expensing (s46(2) general exclusion 3).
		if (co2 <= CAR_MAIN_POOL_MAX_CO2)
			return {
				pool: "main",
				fya: "none",
				aiaEligible: false,
				alternativeRank: 2,
			};
		return {
			pool: "special-rate",
			fya: "none",
			aiaEligible: false,
			alternativeRank: 1,
		};
	}
	if (a.kind === "plant-and-machinery") {
		// Full expensing (100%) over the 40% allowance whenever both are
		// available (MAIN_RATE_FYA_FROM): the most relief in the period. A
		// short-life asset is not excluded from full expensing (s45S, s46), and
		// expenditure it relieves is not pooled (s58(5)).
		const fe = fyaDate && a.newAndUnused;
		if (a.shortLifeAsset && !fe)
			return { pool: "single-asset", aiaEligible: true, alternativeRank: 3 };
		return {
			pool: "main",
			fya: fe ? "full-expensing" : "none",
			aiaEligible: !fe,
			alternativeRank: 2,
		};
	}
	// Integral features, long-life assets, thermal insulation and solar panels: special rate expenditure (s104A).
	const fya = fyaDate && a.newAndUnused;
	return {
		pool: "special-rate",
		fya: fya ? "special-rate-fya" : "none",
		aiaEligible: true,
		alternativeRank: fya ? 4 : 1,
	};
}

const emptyPool = (): PoolResult => ({
	broughtForward: 0,
	additions: 0,
	disposals: 0,
	allowance: 0,
	balancingCharge: 0,
	carriedForward: 0,
});

export function computeCapitalAllowances(
	period: Period,
	input: CapitalAllowancesInput | null | undefined,
	refusals: Refusal[],
	trace: TraceEntry[],
): CapitalAllowancesResult {
	const additions = input?.additions ?? [];
	const disposals = input?.disposals ?? [];
	for (const a of additions) {
		pence(a.cost, `addition ${a.id} cost`);
		if (a.date < period.start || a.date > period.end) {
			refusals.push({
				code: "other-capital-allowances",
				citation: "CAA 2001 s5",
				detail: { asset: a.id, date: a.date },
			});
		}
	}
	for (const d of disposals) {
		pence(d.proceeds, `disposal ${d.id} proceeds`);
		pence(d.originalCost, `disposal ${d.id} originalCost`);
	}

	const limit = aiaLimit(period);
	const allocated = input?.annualInvestmentAllowanceAllocated;
	let aiaAvailable = limit;
	if (allocated !== null && allocated !== undefined) {
		pence(allocated, "annualInvestmentAllowanceAllocated");
		if (allocated > limit) {
			refusals.push({
				code: "aia-allocation-exceeds-limit",
				citation: "CAA 2001 s51A(6), s51E-s51N",
				detail: { limit, allocated },
			});
		}
		aiaAvailable = Math.min(allocated, limit);
	}
	trace.push({
		id: "capitalAllowances.aiaLimit",
		amount: aiaAvailable,
		citations: [...CITE.aia, "CT600 Appendix C v4.2a"],
	});

	const mainPool = emptyPool();
	const specialPool = emptyPool();
	mainPool.broughtForward = pence(
		input?.mainPoolBroughtForward,
		"mainPoolBroughtForward",
	);
	specialPool.broughtForward = pence(
		input?.specialRatePoolBroughtForward,
		"specialRatePoolBroughtForward",
	);

	const classified = additions.map((a) => ({ a, t: classify(a, refusals) }));
	const allocations: CapitalAllowancesResult["allocations"][number][] = [];

	// AIA, lowest alternative relief first, then by date and id for determinism.
	const aiaByAsset = new Map<string, number>();
	const aiaCandidates = classified
		.filter(
			(
				c,
			): c is {
				a: AssetAddition;
				t: Extract<Treatment, { aiaEligible: boolean }>;
			} => c.t !== undefined && "aiaEligible" in c.t && c.t.aiaEligible,
		)
		.sort(
			(x, y) =>
				x.t.alternativeRank - y.t.alternativeRank ||
				x.a.date.localeCompare(y.a.date) ||
				x.a.id.localeCompare(y.a.id),
		);
	let aiaLeft = aiaAvailable;
	for (const { a } of aiaCandidates) {
		const take = Math.min(aiaLeft, a.cost);
		aiaLeft -= take;
		aiaByAsset.set(a.id, take);
	}
	const aia = aiaAvailable - aiaLeft;

	let fullExpensing = 0;
	let specialRateFya = 0;
	let fyaBalanceCarried = 0;
	// Last period's unrelieved 50% FYA balance joins the pool now (CA23230).
	specialPool.additions += pence(
		input?.specialRateFyaBalanceBroughtForward,
		"specialRateFyaBalanceBroughtForward",
	);
	let zeroEmissionCarFya = 0;
	type SinglePool = PoolResult & { cutOff: IsoDate; final: boolean };
	const singlePools = new Map<string, SinglePool>();
	const transfers: { id: string; cutOff: IsoDate; amount: Pence }[] = [];
	const transferred = new Set<string>();
	for (const sp of input?.singleAssetPools ?? []) {
		const wdv = pence(sp.writtenDownValue, `single asset pool ${sp.id}`);
		// s86(2), (4): a pool whose final chargeable period has not ended on or
		// before the cut-off ends at it; its balance goes to the main pool for
		// the first chargeable period ending after the cut-off (s86(5): the
		// special rate pool only for a car, which the engine never pools here).
		if (period.end > sp.cutOff) {
			mainPool.additions += wdv;
			transfers.push({ id: sp.id, cutOff: sp.cutOff, amount: wdv });
			transferred.add(sp.id);
			trace.push({
				id: `capitalAllowances.shortLifeAsset.${sp.id}.cutOff`,
				amount: wdv,
				citations: CITE.shortLifeAssetCutOff,
			});
			continue;
		}
		singlePools.set(sp.id, {
			...emptyPool(),
			broughtForward: wdv,
			cutOff: sp.cutOff,
			final: false,
		});
	}

	for (const { a, t } of classified) {
		if (!t) continue;
		const aiaTaken = aiaByAsset.get(a.id) ?? 0;
		const rest = a.cost - aiaTaken;
		if (t.pool === "zero-emission-car") {
			zeroEmissionCarFya += a.cost;
			allocations.push({
				id: a.id,
				aia: 0,
				firstYearAllowance: a.cost,
				firstYearAllowanceKind: "zero-emission-car-fya",
				toPool: "main",
				pooled: 0,
			});
			continue;
		}
		if (t.pool === "single-asset") {
			// What the AIA leaves goes to the asset's own pool this period, nil
			// when the AIA covers it all (s58(4A), s86(1)).
			singlePools.set(a.id, {
				...emptyPool(),
				additions: rest,
				cutOff: shortLifeAssetCutOff(period.end, a.date),
				final: false,
			});
			trace.push({
				id: `capitalAllowances.shortLifeAsset.${a.id}.pooled`,
				amount: rest,
				citations: CITE.shortLifeAsset,
			});
			allocations.push({
				id: a.id,
				aia: aiaTaken,
				firstYearAllowance: 0,
				toPool: "single-asset",
				pooled: rest,
			});
			continue;
		}
		if (t.pool === "main") {
			if (t.fya === "full-expensing") {
				fullExpensing += a.cost;
				allocations.push({
					id: a.id,
					aia: 0,
					firstYearAllowance: a.cost,
					firstYearAllowanceKind: "full-expensing",
					toPool: "none",
					pooled: 0,
				});
			} else {
				// The part not covered by AIA is allocated to the pool in the same period (s58(4A)).
				mainPool.additions += rest;
				allocations.push({
					id: a.id,
					aia: aiaTaken,
					firstYearAllowance: 0,
					toPool: "main",
					pooled: rest,
				});
			}
			continue;
		}
		if (t.fya === "special-rate-fya" && rest > 0) {
			const fya = mulDiv(rest, 50, 100, "down");
			specialRateFya += fya;
			// The unrelieved half is pooled in a later period, not this one
			// (CA23230; CA23174AB example; CA23085 Icarus Airways example).
			fyaBalanceCarried += rest - fya;
			allocations.push({
				id: a.id,
				aia: aiaTaken,
				firstYearAllowance: fya,
				firstYearAllowanceKind: "special-rate-fya",
				toPool: "special-rate",
				pooled: 0,
			});
		} else {
			specialPool.additions += rest;
			allocations.push({
				id: a.id,
				aia: aiaTaken,
				firstYearAllowance: 0,
				toPool: "special-rate",
				pooled: rest,
			});
		}
	}

	// Disposals: disposal value capped at original cost (s62).
	const fyaCharges = { fullExpensing: 0, specialRateFya: 0 };
	for (const d of disposals) {
		const value = Math.min(d.proceeds, d.originalCost);
		switch (d.pool) {
			case "main":
				mainPool.disposals += value;
				break;
			case "special-rate":
				specialPool.disposals += value;
				break;
			case "full-expensing": {
				// Balancing charge = relevant proportion of the disposal value, the
				// proportion being expenditure on which full expensing was claimed
				// over the asset's total expenditure; the rest of the disposal value
				// goes to the main pool (s59A; CA23174AD).
				const claimed = Math.min(
					pence(
						d.firstYearAllowanceClaimedOn ?? d.originalCost,
						`disposal ${d.id} claimed`,
					),
					d.originalCost,
				);
				const charge =
					d.originalCost === 0
						? 0
						: mulDiv(value, claimed, d.originalCost, "half-up");
				fyaCharges.fullExpensing += charge;
				mainPool.disposals += value - charge;
				break;
			}
			case "special-rate-fya": {
				// Relevant proportion = (expenditure on which the 50% FYA was claimed
				// / 2) / total expenditure; the rest goes to the special rate pool
				// (s59B; CA23174AE).
				const claimed = Math.min(
					pence(
						d.firstYearAllowanceClaimedOn ?? d.originalCost,
						`disposal ${d.id} claimed`,
					),
					d.originalCost,
				);
				const charge =
					d.originalCost === 0
						? 0
						: mulDiv(value, claimed, 2 * d.originalCost, "half-up");
				fyaCharges.specialRateFya += charge;
				specialPool.disposals += value - charge;
				break;
			}
			case "single-asset": {
				if (d.singleAssetPoolId && transferred.has(d.singleAssetPoolId)) {
					// The asset stopped being a short-life asset at the cut-off
					// (s86(2)(c)): its disposal value goes to the main pool.
					mainPool.disposals += value;
					break;
				}
				const pool = d.singleAssetPoolId
					? singlePools.get(d.singleAssetPoolId)
					: undefined;
				if (!pool) {
					refusals.push({
						code: "disposal-pool-unknown",
						citation: "CAA 2001 s54(3)",
						detail: { disposal: d.id },
					});
					break;
				}
				pool.disposals += value;
				// A disposal closes the single asset pool: final chargeable period (s65(1)).
				pool.final = true;
				break;
			}
		}
	}
	trace.push({
		id: "capitalAllowances.fyaBalancingCharges",
		amount: fyaCharges.fullExpensing + fyaCharges.specialRateFya,
		citations: CITE.fyaDisposal,
	});

	const fraction = yearFraction(period);
	const smallLimit = mulDiv(
		SMALL_POOL_LIMIT,
		fraction.numerator,
		fraction.denominator,
		"down",
	);
	const settle = (
		pool: PoolResult,
		rate: { numerator: number; denominator: number },
		kind: "main" | "special",
	): void => {
		const balance = pool.broughtForward + pool.additions - pool.disposals;
		if (balance < 0) {
			pool.balancingCharge = -balance;
			pool.carriedForward = 0;
			trace.push({
				id: `capitalAllowances.${kind}Pool.balancingCharge`,
				amount: pool.balancingCharge,
				citations: CITE.balancingCharge,
			});
			return;
		}
		if (balance > 0 && balance <= smallLimit) {
			pool.allowance = balance;
			trace.push({
				id: `capitalAllowances.${kind}Pool.smallPool`,
				amount: balance,
				citations: CITE.smallPool,
			});
		} else {
			pool.allowance = mulDiv(
				balance,
				rate.numerator * fraction.numerator,
				rate.denominator * fraction.denominator,
				"down",
			);
			trace.push({
				id: `capitalAllowances.${kind}Pool.wda`,
				amount: pool.allowance,
				citations: kind === "main" ? CITE.mainWda : CITE.specialWda,
			});
		}
		pool.carriedForward = balance - pool.allowance;
	};
	const mainRate = mainRateBasisPoints(period);
	settle(mainPool, { numerator: mainRate, denominator: 10_000 }, "main");
	settle(
		specialPool,
		{ numerator: SPECIAL_RATE_BASIS_POINTS, denominator: 10_000 },
		"special",
	);

	const singleResults: ShortLifeAssetPoolResult[] = [];
	for (const [id, pool] of singlePools) {
		const balance = pool.broughtForward + pool.additions - pool.disposals;
		if (pool.final) {
			// Final chargeable period: balancing allowance or charge (s55(2), (3)).
			if (balance >= 0) pool.allowance = balance;
			else pool.balancingCharge = -balance;
			pool.carriedForward = 0;
		} else {
			pool.allowance = mulDiv(
				clamp0(balance),
				mainRate * fraction.numerator,
				10_000 * fraction.denominator,
				"down",
			);
			pool.carriedForward = balance - pool.allowance;
		}
		trace.push({
			id: `capitalAllowances.singleAsset.${id}`,
			amount: pool.allowance - pool.balancingCharge,
			citations: CITE.singleAsset,
		});
		const { cutOff, final, ...figures } = pool;
		singleResults.push({
			id,
			...figures,
			cutOff,
			status: final ? "final" : "open",
		});
	}

	trace.push({ id: "capitalAllowances.aia", amount: aia, citations: CITE.aia });
	trace.push({
		id: "capitalAllowances.fullExpensing",
		amount: fullExpensing,
		citations: CITE.fullExpensing,
	});
	trace.push({
		id: "capitalAllowances.specialRateFya",
		amount: specialRateFya,
		citations: CITE.specialRateFya,
	});
	trace.push({
		id: "capitalAllowances.zeroEmissionCarFya",
		amount: zeroEmissionCarFya,
		citations: CITE.zeroEmissionCar,
	});

	const totalAllowances =
		aia +
		fullExpensing +
		specialRateFya +
		zeroEmissionCarFya +
		mainPool.allowance +
		specialPool.allowance +
		singleResults.reduce((t, p) => t + p.allowance, 0);
	const totalBalancingCharges =
		mainPool.balancingCharge +
		specialPool.balancingCharge +
		fyaCharges.fullExpensing +
		fyaCharges.specialRateFya +
		singleResults.reduce((t, p) => t + p.balancingCharge, 0);
	trace.push({
		id: "capitalAllowances.total",
		amount: totalAllowances,
		citations: ["CAA 2001 s247"],
	});
	trace.push({
		id: "capitalAllowances.balancingCharges",
		amount: totalBalancingCharges,
		citations: ["CAA 2001 s247"],
	});

	return {
		aiaLimit: aiaAvailable,
		aia,
		fullExpensing,
		specialRateFya,
		zeroEmissionCarFya,
		mainPool,
		specialRatePool: specialPool,
		singleAssetPools: singleResults,
		shortLifeAssetTransfers: transfers,
		firstYearAllowanceBalancingCharges: fyaCharges,
		specialRateFyaBalanceCarriedForward: fyaBalanceCarried,
		mainRateBasisPoints: mainRate,
		allocations,
		totalAllowances,
		totalBalancingCharges,
	};
}

export type { Pence };
