/**
 * A seeded generator of varied corporation tax inputs inside the engine's
 * scope, for the Local Test Service stress run (scripts/lts-stress.ts).
 *
 * Every input is built from one PRNG stream (mulberry32), so a seed always
 * gives the same set. The generator aims at the edges HMRC's business rules
 * and calculator check: periods (full year, short, 366 days, straddling
 * 1 April and the 1 April 2026 main rate change, FY2023 to FY2027), profits
 * placed on and around the small profits and upper limits after division by
 * associated companies, losses on both sides of 1 April 2017 and the Part 7ZA
 * restriction, every capital allowance the engine models, non-trading
 * income, donations, exempt distributions and loans to participators.
 *
 * A case the engine refuses is outside its scope by construction of the
 * generator, not a defect: `generateCases` skips it and counts the refusal
 * codes, so the stress run reports how much of the space was out of scope.
 */
import { computeCorporationTax } from "../src/engine/compute.js";
import { addDays, daysInclusive, endOfMonthsFrom } from "../src/engine/dates.js";
import type {
	AddBack,
	AssetAddition,
	AssetDisposal,
	CtComputation,
	CtInput,
	Deduction,
	LoanRepayment,
	LoansToParticipatorsInput,
	ParticipatorLoan,
	SingleAssetPoolBroughtForward,
} from "../src/engine/types.js";

/**
 * The date the generated returns are made. HMRC's rules reject a repayment
 * dated after the day the return is processed (CT600A rules SA018.2,
 * SA051.1), so no repayment is generated after it, and a later repayment is
 * relieved only when nine months have passed since the end of the
 * accounting period it falls in (CTA 2010 s458(5)). Fixed, so a seed gives
 * the same set on any later day.
 */
export const RETURN_DATE = "2026-12-28";

export interface Rng {
	next(): number;
	int(min: number, max: number): number;
	pick<T>(items: readonly T[]): T;
	chance(p: number): boolean;
}

export function mulberry32(seed: number): Rng {
	let a = seed >>> 0;
	const next = (): number => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	return {
		next,
		int: (min, max) => min + Math.floor(next() * (max - min + 1)),
		pick: (items) => items[Math.floor(next() * items.length)] as never,
		chance: (p) => next() < p,
	};
}

export interface StressCase {
	id: string;
	/** Which families of features the case exercises, for the report. */
	tags: string[];
	input: CtInput;
	computation: CtComputation;
}

const pounds = (n: number): number => Math.round(n) * 100;
const penceAmount = (r: Rng, maxPounds: number): number =>
	r.int(0, maxPounds) * 100 + r.int(0, 99);

/** A date inside the period, as the r-th fraction of its days. */
const dateIn = (r: Rng, start: string, end: string): string =>
	addDays(start, r.int(0, daysInclusive(start, end) - 1));

function genPeriod(r: Rng, tags: string[]): { start: string; end: string } {
	const kind = r.pick([
		"full",
		"full",
		"full",
		"short",
		"straddle",
		"straddle",
		"leap",
		"fy-aligned",
		"rate-change",
	] as const);
	tags.push(`period:${kind}`);
	// Start between 2 April 2022 and 1 April 2027 so the period ends on or
	// after 1 April 2023 and on or before 31 March 2028 (FY2023 to FY2027).
	const lastStart = "2027-04-01";
	switch (kind) {
		case "full": {
			const start = addDays(
				"2022-04-02",
				r.int(0, daysInclusive("2022-04-02", lastStart) - 1),
			);
			return { start, end: endOfMonthsFrom(start, 12) };
		}
		case "fy-aligned": {
			const y = r.int(2023, 2027);
			return { start: `${y}-04-01`, end: `${y + 1}-03-31` };
		}
		case "short": {
			const start = addDays(
				"2023-01-01",
				r.int(0, daysInclusive("2023-01-01", "2027-06-30") - 1),
			);
			let end = addDays(start, r.int(30, 360));
			if (end < "2023-04-01") end = addDays("2023-04-01", r.int(0, 60));
			if (end > "2028-03-31") end = "2028-03-31";
			if (end >= endOfMonthsFrom(start, 12))
				end = addDays(endOfMonthsFrom(start, 12), -1);
			return { start, end };
		}
		case "straddle": {
			// Starts between October and March, so it crosses 1 April.
			const y = r.int(2022, 2026);
			const start = addDays(`${y}-10-01`, r.int(0, 181));
			const months = r.chance(0.7) ? 12 : r.int(7, 11);
			const end =
				months === 12
					? endOfMonthsFrom(start, 12)
					: addDays(endOfMonthsFrom(start, months), r.int(-10, 10));
			if (end < "2023-04-01" || end > "2028-03-31")
				return { start: "2023-01-01", end: "2023-12-31" };
			return { start, end };
		}
		case "leap": {
			// 366-day periods: 12 months containing 29 February.
			const start = r.pick([
				"2023-03-01",
				"2023-04-01",
				"2023-06-15",
				"2024-01-01",
				"2027-03-01",
				"2027-04-01",
			]);
			return { start, end: endOfMonthsFrom(start, 12) };
		}
		case "rate-change": {
			// Straddling 1 April 2026: hybrid main pool rate (FA 2026 s28).
			const start = addDays("2025-04-02", r.int(0, 363));
			return {
				start,
				end: r.chance(0.8)
					? endOfMonthsFrom(start, 12)
					: addDays(start, r.int(200, 330)),
			};
		}
	}
}

function genCapitalAllowances(
	r: Rng,
	period: { start: string; end: string },
	tags: string[],
): CtInput["capitalAllowances"] {
	if (r.chance(0.25)) return undefined;
	tags.push("ca");
	const additions: AssetAddition[] = [];
	const disposals: AssetDisposal[] = [];
	const n = r.int(0, 5);
	for (let i = 0; i < n; i++) {
		const kind = r.pick([
			"plant-and-machinery",
			"plant-and-machinery",
			"plant-and-machinery",
			"integral-feature",
			"long-life-asset",
			"thermal-insulation",
			"solar-panels",
			"car",
			"car",
		] as const);
		const big = r.chance(0.12);
		const cost = big
			? pounds(r.int(200_000, 1_400_000))
			: penceAmount(r, r.pick([2_000, 20_000, 80_000]));
		if (cost === 0) continue;
		const a: AssetAddition = {
			id: `a${i}`,
			kind,
			date: dateIn(r, period.start, period.end),
			cost,
			newAndUnused: r.chance(0.6),
		};
		if (kind === "car") {
			a.co2GramsPerKm = r.pick([0, 0, 1, 50, 51, 110, 160]);
			tags.push(
				`car:${a.co2GramsPerKm === 0 ? "zero" : a.co2GramsPerKm <= 50 ? "main" : "special"}`,
			);
		} else if (kind === "plant-and-machinery" && r.chance(0.25)) {
			// New ones get full expensing from 1 April 2023, second-hand ones
			// the AIA and then their own pool (CAA 2001 s58(4A), s86).
			a.shortLifeAsset = true;
			tags.push(
				`short-life:${a.newAndUnused && a.date >= "2023-04-01" ? "full-expensing" : "pooled"}`,
			);
		}
		tags.push(`add:${kind}`);
		additions.push(a);
	}
	const ca: NonNullable<CtInput["capitalAllowances"]> = { additions };
	if (r.chance(0.6))
		ca.mainPoolBroughtForward = r.chance(0.2)
			? penceAmount(r, 1_200)
			: penceAmount(r, 60_000);
	if (r.chance(0.4))
		ca.specialRatePoolBroughtForward = r.chance(0.25)
			? penceAmount(r, 1_200)
			: penceAmount(r, 40_000);
	if (r.chance(0.15)) {
		ca.specialRateFyaBalanceBroughtForward = penceAmount(r, 30_000);
		tags.push("srfya-balance-bf");
	}
	if (r.chance(0.2)) {
		// Short-life asset pools brought forward: some at nil (the AIA took
		// the cost), some reaching the cut-off (CAA 2001 s86(2), (4)): before
		// the period ends (moved to the main pool), on its last day (still a
		// pool), or later.
		const pools: SingleAssetPoolBroughtForward[] = [];
		ca.singleAssetPools = pools;
		const poolCount = r.int(1, 2);
		for (let i = 0; i < poolCount; i++) {
			const cut = r.pick(["later", "later", "before", "on-end"] as const);
			const cutOff =
				cut === "on-end"
					? period.end
					: cut === "before"
						? addDays(
								period.start,
								r.int(-1, daysInclusive(period.start, period.end) - 2),
							)
						: addDays(period.end, r.int(1, 2_900));
			const nil = r.chance(0.25);
			pools.push({
				id: `sla-bf${i}`,
				kind: "short-life-asset",
				writtenDownValue: nil ? 0 : penceAmount(r, 8_000),
				cutOff,
			});
			tags.push(`sla-bf:${nil ? "nil" : "wdv"}:cut-${cut}`);
		}
	}
	if (r.chance(0.1)) {
		ca.annualInvestmentAllowanceAllocated = pounds(r.int(0, 200_000));
		tags.push("aia-shared");
	}
	const nd = r.chance(0.4) ? r.int(1, 3) : 0;
	for (let i = 0; i < nd; i++) {
		const pool = r.pick([
			"main",
			"main",
			"special-rate",
			"full-expensing",
			"special-rate-fya",
			"single-asset",
		] as const);
		// A short-life asset pool brought forward, or one made this period.
		const slaIds = [
			...(ca.singleAssetPools ?? []).map((p) => p.id),
			...additions
				.filter(
					(a) =>
						a.shortLifeAsset && !(a.newAndUnused && a.date >= "2023-04-01"),
				)
				.map((a) => a.id),
		];
		if (pool === "single-asset" && slaIds.length === 0) continue;
		const originalCost = penceAmount(r, 50_000) + 100;
		const proceeds = r.chance(0.15)
			? originalCost + penceAmount(r, 5_000)
			: penceAmount(r, Math.floor(originalCost / 100));
		const d: AssetDisposal = {
			id: `d${i}`,
			date: dateIn(r, period.start, period.end),
			proceeds,
			originalCost,
			pool,
		};
		if (pool === "single-asset") {
			const id = r.pick(slaIds);
			const made = additions.find((a) => a.id === id);
			// A disposal of this period's asset comes after it was bought.
			if (made) {
				if (d.date < made.date) d.date = made.date;
				d.originalCost = made.cost;
				if (d.proceeds > made.cost && !r.chance(0.15))
					d.proceeds = Math.floor(made.cost / 3);
			}
			d.singleAssetPoolId = id;
			tags.push(
				`disposal:single-asset:${made ? "same-period" : "brought-forward"}`,
			);
		}
		if ((pool === "full-expensing" || pool === "special-rate-fya") && r.chance(0.3))
			d.firstYearAllowanceClaimedOn = Math.floor(originalCost / 2);
		tags.push(`disposal:${pool}`);
		disposals.push(d);
	}
	if (disposals.length > 0) ca.disposals = disposals;
	return ca;
}

function genLoans(
	r: Rng,
	period: { start: string; end: string },
	tags: string[],
): LoansToParticipatorsInput | undefined {
	if (!r.chance(0.2)) return undefined;
	tags.push("s455");
	const loans: ParticipatorLoan[] = [];
	const names = ["Ann Director", "Bob Shareholder", "Cy Participator"];
	const n = r.int(1, 3);
	const nineMonths = endOfMonthsFrom(addDays(period.end, 1), 9);
	for (let i = 0; i < n; i++) {
		const amount = penceAmount(r, r.pick([3_000, 20_000, 120_000])) + 100_00;
		const loan: ParticipatorLoan = {
			participator: names[i % names.length] as string,
			date: dateIn(r, period.start, period.end),
			amount,
			repayments: [],
		};
		const repayments: LoanRepayment[] = [];
		const kinds = r.int(0, 3);
		let left = amount;
		for (let k = 0; k < kinds && left > 100; k++) {
			const when = r.pick([
				"before-end",
				"within-nine",
				"later-due",
				"later-not-due",
			] as const);
			const value = Math.max(Math.floor(left * r.int(10, 100)) / 100, 100);
			const amt = Math.min(Math.floor(value), left);
			left -= amt;
			const date =
				when === "before-end"
					? dateIn(r, loan.date, period.end)
					: when === "within-nine"
						? dateIn(r, addDays(period.end, 1), nineMonths)
						: dateIn(r, addDays(nineMonths, 1), addDays(nineMonths, 400));
			if (date > RETURN_DATE) continue;
			// The accounting period the repayment falls in, assuming 12-month periods follow this one.
			let apEnd = period.end;
			while (apEnd < date) apEnd = endOfMonthsFrom(addDays(apEnd, 1), 12);
			const due = endOfMonthsFrom(addDays(apEnd, 1), 9) <= RETURN_DATE;
			repayments.push({
				date,
				amount: amt,
				kind: r.chance(0.2) ? "released" : "repaid",
				...(when === "later-due" && due ? { reliefDueNow: true } : {}),
			});
			tags.push(`s455:${when === "later-due" && !due ? "later-not-due" : when}`);
		}
		loan.repayments = repayments;
		loans.push(loan);
	}
	const out: LoansToParticipatorsInput = { loans, returnDate: RETURN_DATE };
	if (r.chance(0.2)) {
		const first = loans[0] as ParticipatorLoan;
		const rep = first.repayments?.find((x) => x.date > period.end);
		if (rep) {
			out.laterAdvances = [
				{
					participator: first.participator,
					date: addDays(rep.date, r.int(1, 25)),
					amount: pounds(r.int(5_000, 20_000)),
				},
			];
			tags.push("s455:30-day");
		}
	}
	return out;
}

/** The limits a single company's profits are measured against, for the targets. */
function limitsFor(period: { start: string; end: string }, associated: number) {
	const days = daysInclusive(period.start, period.end);
	const twelve = endOfMonthsFrom(period.start, 12) === period.end;
	const scale = twelve ? 1 : days / 365;
	return {
		lower: (50_000 * scale) / (1 + associated),
		upper: (250_000 * scale) / (1 + associated),
	};
}

function genInput(r: Rng, tags: string[]): CtInput {
	const period = genPeriod(r, tags);
	const associatedCompanies = r.pick([0, 0, 0, 0, 1, 1, 2, 3, 5, 9]);
	if (associatedCompanies > 0) tags.push("associated");
	const { lower, upper } = limitsFor(period, associatedCompanies);
	const band = r.pick([
		"below-lower",
		"at-lower",
		"marginal",
		"marginal",
		"at-upper",
		"above-upper",
		"large",
		"restricted",
		"loss",
		"nil",
	] as const);
	tags.push(`profit:${band}`);
	let target: number;
	switch (band) {
		case "below-lower":
			target = r.int(1, Math.max(1, Math.floor(lower)));
			break;
		case "at-lower":
			target = Math.floor(lower) + r.int(-3, 3);
			break;
		case "marginal":
			target = r.int(Math.ceil(lower), Math.floor(upper));
			break;
		case "at-upper":
			target = Math.floor(upper) + r.int(-3, 3);
			break;
		case "above-upper":
			target = r.int(Math.ceil(upper), Math.ceil(upper) * 4);
			break;
		case "large":
			target = r.int(1_000_000, 9_000_000);
			break;
		case "restricted":
			// Above the GBP 5m deductions allowance, so Part 7ZA bites on the losses set below.
			target = r.int(5_500_000, 25_000_000);
			break;
		case "loss":
			target = -r.int(1, 300_000);
			break;
		case "nil":
			target = 0;
			break;
	}
	const addBacks: AddBack[] = [];
	const deductions: Deduction[] = [];
	const addBackKinds = [
		"depreciation",
		"amortisation",
		"loss-on-disposal",
		"client-entertaining",
		"fines-and-penalties",
		"political-donations",
		"charitable-donations",
		"capital-expenditure-expensed",
		"non-trade-expense",
	] as const;
	for (let i = r.int(0, 3); i > 0; i--)
		addBacks.push({
			kind: r.pick(addBackKinds),
			amount: penceAmount(r, 15_000) + 1,
		});
	const input: CtInput = {
		period,
		accountingProfitBeforeTax: 0,
		associatedCompanies,
		turnover: r.chance(0.8) ? penceAmount(r, 2_000_000) : undefined,
	};
	if (addBacks.length > 0) input.addBacks = addBacks;
	if (r.chance(0.3)) {
		input.nonTradingIncome = { interest: penceAmount(r, 6_000) };
		deductions.push({
			kind: "interest-receivable",
			amount: input.nonTradingIncome.interest ?? 0,
		});
		tags.push("interest");
	}
	if (r.chance(0.2)) {
		const property = penceAmount(r, 40_000);
		input.nonTradingIncome = {
			...input.nonTradingIncome,
			propertyBusinessProfit: property,
		};
		deductions.push({ kind: "property-income", amount: property });
		tags.push("property");
	}
	if (r.chance(0.15)) {
		deductions.push({
			kind: r.pick(["non-taxable-income", "profit-on-disposal"] as const),
			amount: penceAmount(r, 5_000) + 1,
		});
	}
	if (deductions.length > 0) input.deductions = deductions;
	if (r.chance(0.15)) {
		input.qualifyingCharitableDonations = penceAmount(r, 8_000);
		tags.push("donations");
	}
	if (r.chance(0.2)) {
		input.exemptDistributions = penceAmount(r, r.pick([5_000, 60_000]));
		tags.push("exempt-distributions");
	}
	const ca = genCapitalAllowances(r, period, tags);
	if (ca) input.capitalAllowances = ca;
	const losses: NonNullable<CtInput["losses"]> = {};
	if (r.chance(0.25)) {
		losses.broughtForwardPre2017 = penceAmount(
			r,
			r.pick([20_000, 200_000, 8_000_000]),
		);
		tags.push("loss:pre2017");
	}
	if (r.chance(0.3)) {
		losses.broughtForwardPost2017 = penceAmount(
			r,
			r.pick([20_000, 200_000, 8_000_000]),
		);
		tags.push("loss:post2017");
		if (r.chance(0.2)) {
			losses.post2017Claim = penceAmount(r, 30_000);
			tags.push("loss:post2017-stated-claim");
		}
	}
	if (band === "loss" || r.chance(0.1)) {
		losses.currentYearClaim = r.chance(0.7);
		if (losses.currentYearClaim) tags.push("loss:s37-current");
		if (losses.currentYearClaim && r.chance(0.5)) {
			losses.carryBackAvailableProfits = penceAmount(r, 100_000);
			tags.push("loss:s37-carry-back");
		}
	}
	if (r.chance(0.08)) {
		losses.carriedBackFromLaterPeriod = penceAmount(r, 50_000);
		tags.push("loss:from-later");
	}
	if (band === "restricted") {
		// One stream only, and no donations: the engine refuses the restriction
		// on both streams or alongside qualifying donations.
		delete losses.broughtForwardPre2017;
		delete losses.broughtForwardPost2017;
		delete losses.post2017Claim;
		delete input.qualifyingCharitableDonations;
		const amount = pounds(r.int(3_000_000, 30_000_000));
		if (r.chance(0.5)) losses.broughtForwardPre2017 = amount;
		else losses.broughtForwardPost2017 = amount;
		tags.push(`loss:restricted-${losses.broughtForwardPre2017 ? "s45" : "s45A"}`);
	}
	if (Object.keys(losses).length > 0) input.losses = losses;
	const loans = genLoans(r, period, tags);
	if (loans) input.loansToParticipators = loans;

	// Place the taxable total profits on the target: compute once with no
	// accounts profit and shift the accounts profit by the gap. The gap is
	// exact while the trading result stays positive and losses do not bind.
	const probe = computeCorporationTax({ ...input, accountingProfitBeforeTax: 0 });
	const base = probe.status === "computed" ? probe.taxableTotalProfits : 0;
	const tradingBase = probe.status === "computed" ? probe.tradingResult : 0;
	let pbt = target * 100 - base + r.int(0, 99);
	if (band === "loss") pbt = target * 100 - tradingBase - r.int(0, 99);
	if (band === "nil") pbt = -tradingBase;
	input.accountingProfitBeforeTax = pbt;
	return input;
}

export interface GeneratedSet {
	cases: StressCase[];
	/** Inputs the engine refused, by refusal code: outside its scope. */
	skipped: Record<string, number>;
}

export function generateCases(seed: number, count: number): GeneratedSet {
	const r = mulberry32(seed);
	const cases: StressCase[] = [];
	const skipped: Record<string, number> = {};
	let attempt = 0;
	while (cases.length < count) {
		attempt += 1;
		if (attempt > count * 10) throw new Error("generator refuses too often");
		const tags: string[] = [];
		const input = genInput(r, tags);
		const result = computeCorporationTax(input);
		if (result.status === "refused") {
			for (const code of new Set(result.refusals.map((x) => x.code)))
				skipped[code] = (skipped[code] ?? 0) + 1;
			continue;
		}
		cases.push({
			id: `s${seed}-${String(cases.length).padStart(4, "0")}`,
			tags,
			input,
			computation: result,
		});
	}
	return { cases, skipped };
}
