/**
 * Corporation tax rates and limits by financial year, and the main
 * rate / small profits rate / marginal relief computation.
 *
 * The computation follows HMRC's own validation algorithm for box 435,
 * "Appendix B - CT Return Business Rules Addendum, MRR Validation" v9.0a
 * (section 2.2, companies with no ring fence profits), so that the figures
 * this engine files are the figures HMRC recomputes:
 *
 * - profits and augmented profits are apportioned to each financial year by
 *   days in the accounting period (CTA 2010 s8(3)-(5), s1172);
 * - the limits are divided by one plus the number of associated companies
 *   (CTA 2010 s18D(3)) and reduced for a short period by days / 365, or / 366
 *   when the period has 366 days (s18D(4)), per financial year part;
 * - marginal relief is F x (U - A) x N / A (CTA 2010 s18B(2)) with
 *   F = 3/200 (s18C).
 */
import {
	daysInclusive,
	financialYearEnd,
	financialYearOf,
	maxDate,
	minDate,
} from "./dates.js";
import type { FinancialYearPart, IsoDate, Pence, Period } from "./types.js";

export interface FinancialYearRates {
	/** Main rate in basis points (2500 = 25%). */
	mainRate: number;
	/**
	 * Small profits rate and marginal relief (CTA 2010 Part 3, from FY2023).
	 * Absent for FY2022, when one rate of 19% applied to all profits.
	 */
	smallProfits?: {
		/** Small profits rate in basis points. */
		rate: number;
		/** Lower limit in pence (CTA 2010 s18D(2)). */
		lowerLimit: Pence;
		/** Upper limit in pence. */
		upperLimit: Pence;
		/** Standard fraction (CTA 2010 s18C). */
		fraction: { numerator: number; denominator: number };
	};
	/** The enactment that charges corporation tax for the year at these rates. */
	citation: string;
}

const SMALL_PROFITS = {
	rate: 1900,
	lowerLimit: 50_000_00,
	upperLimit: 250_000_00,
	fraction: { numerator: 3, denominator: 200 },
} as const;

/**
 * Financial years the engine knows (CTM03910). A period reaching into a later
 * year is refused until the charge for that year is enacted and added here:
 * FY2028 is announced (Budget 2026) but not enacted at 2026-12-28.
 */
export const FINANCIAL_YEAR_RATES: Readonly<Record<number, FinancialYearRates>> = {
	// Only reached by a period that starts in FY2022 and ends after 31 March 2023 (CTM03955).
	2022: {
		mainRate: 1900,
		citation: "FA 2021 s5 (charge and main rate for FY2022); CTM03955",
	},
	2023: {
		mainRate: 2500,
		smallProfits: SMALL_PROFITS,
		citation: "FA 2021 s6, s7, Sch 1 (CTA 2010 s18A-s18N); CTM03910",
	},
	2024: {
		mainRate: 2500,
		smallProfits: SMALL_PROFITS,
		citation: "F(No.2)A 2023 s5, s6; CTM03910",
	},
	2025: {
		mainRate: 2500,
		smallProfits: SMALL_PROFITS,
		citation: "F(No.2)A 2024 s12, s13; CTM03910",
	},
	2026: { mainRate: 2500, smallProfits: SMALL_PROFITS, citation: "FA 2025 s13, s14" },
	2027: { mainRate: 2500, smallProfits: SMALL_PROFITS, citation: "FA 2026 s11, s12" },
};

export const FIRST_SUPPORTED_FY = 2023;
export const LAST_SUPPORTED_FY = Math.max(
	...Object.keys(FINANCIAL_YEAR_RATES).map(Number),
);

export interface Fraction {
	n: bigint;
	d: bigint;
}

const frac = (n: bigint | number, d: bigint | number = 1n): Fraction => {
	let nn = BigInt(n);
	let dd = BigInt(d);
	if (dd < 0n) {
		nn = -nn;
		dd = -dd;
	}
	return { n: nn, d: dd };
};
const add = (a: Fraction, b: Fraction): Fraction =>
	frac(a.n * b.d + b.n * a.d, a.d * b.d);
const sub = (a: Fraction, b: Fraction): Fraction =>
	frac(a.n * b.d - b.n * a.d, a.d * b.d);
const mul = (a: Fraction, b: Fraction): Fraction => frac(a.n * b.n, a.d * b.d);
const div = (a: Fraction, b: Fraction): Fraction => frac(a.n * b.d, a.d * b.n);
const cmp = (a: Fraction, b: Fraction): number => {
	const l = a.n * b.d;
	const r = b.n * a.d;
	return l < r ? -1 : l > r ? 1 : 0;
};
/** Rounds a fraction of pence to whole pence, halves away from zero. */
const roundHalfUp = (a: Fraction): number => {
	const neg = a.n < 0n;
	const n = neg ? -a.n : a.n;
	const q = (2n * n + a.d) / (2n * a.d);
	return Number(neg ? -q : q);
};

export interface FinancialYearSplit {
	financialYear: number;
	start: IsoDate;
	end: IsoDate;
	days: number;
}

/** The parts of an accounting period in each financial year (at most two for a period of 12 months or less). */
export function splitByFinancialYear(period: Period): FinancialYearSplit[] {
	const out: FinancialYearSplit[] = [];
	let fy = financialYearOf(period.start);
	while (true) {
		const start = maxDate(period.start, `${fy}-04-01`);
		if (start > period.end) break;
		const end = minDate(period.end, financialYearEnd(fy));
		out.push({ financialYear: fy, start, end, days: daysInclusive(start, end) });
		fy += 1;
	}
	return out;
}

export interface TaxByFinancialYearInput {
	period: Period;
	/** Taxable total profits, whole pounds in pence (box 315). */
	taxableTotalProfits: Pence;
	/** Exempt distributions (box 620), whole pounds in pence. */
	exemptDistributions: Pence;
	associatedCompanies: number;
}

const sameLimits = (a: FinancialYearRates, b: FinancialYearRates): boolean =>
	a.smallProfits?.lowerLimit === b.smallProfits?.lowerLimit &&
	a.smallProfits?.upperLimit === b.smallProfits?.upperLimit;

/**
 * Corporation tax for each financial year part of the period (boxes 330 to
 * 395) and, exactly, the marginal relief of each part (Appendix B
 * mscrdueap1, mscrdueap2).
 *
 * Where the limits are the same in both years they are reduced by the
 * period's days over 365 (366 for a 366-day period); where they differ (a
 * period straddling 1 April 2023), each part is a notional period whose limits
 * are reduced by its days over the days in its financial year (CTM03955;
 * Appendix B msfy1ratio).
 */
function exactParts(
	input: TaxByFinancialYearInput,
): { part: FinancialYearPart; relief: Fraction }[] {
	const { period, taxableTotalProfits, exemptDistributions, associatedCompanies } =
		input;
	const daysInPeriod = daysInclusive(period.start, period.end);
	const parts = splitByFinancialYear(period);
	const rates = parts.map((p) => {
		const r = FINANCIAL_YEAR_RATES[p.financialYear];
		if (!r) throw new RangeError(`no rates for FY${p.financialYear}`);
		return r;
	});
	const limitsChange = rates.some(
		(r) => !sameLimits(r, rates[0] as FinancialYearRates),
	);
	const pounds = taxableTotalProfits / 100;
	// Box 335 split (HMRC rule 9198): whole pounds, first year rounded half up,
	// the second year takes the rest so the rows add up to box 315.
	const firstProfitPounds =
		parts.length > 1
			? Math.floor(
					(pounds * (parts[0]?.days ?? 0) * 2 + daysInPeriod) /
						(2 * daysInPeriod),
				)
			: pounds;
	const divisor = frac(1 + associatedCompanies);
	return parts.map((part, index) => {
		const r = rates[index] as FinancialYearRates;
		const share = frac(part.days, daysInPeriod);
		const fyDays = daysInclusive(
			`${part.financialYear}-04-01`,
			financialYearEnd(part.financialYear),
		);
		const ratio = limitsChange
			? frac(part.days, fyDays)
			: frac(part.days, daysInPeriod === 366 ? 366 : 365);
		const augmented = mul(frac(taxableTotalProfits + exemptDistributions), share);
		const basic = mul(frac(taxableTotalProfits), share);
		const profitPounds =
			index === 0 ? firstProfitPounds : pounds - firstProfitPounds;
		const profits = profitPounds * 100;
		let treatment: FinancialYearPart["treatment"] = "main-rate";
		let relief: Fraction = frac(0);
		let lower: Fraction = frac(0);
		let upper: Fraction = frac(0);
		const sp = r.smallProfits;
		if (sp) {
			lower = div(mul(frac(sp.lowerLimit), ratio), divisor);
			upper = div(mul(frac(sp.upperLimit), ratio), divisor);
			if (cmp(augmented, lower) <= 0) {
				treatment = "small-profits-rate";
			} else if (cmp(augmented, upper) < 0) {
				treatment = "marginal-relief";
				// (m - p) x (i / p) x F (Appendix B mscrdueap1; CTA 2010 s18B(2)).
				const f = frac(sp.fraction.numerator, sp.fraction.denominator);
				relief = mul(mul(sub(upper, augmented), div(basic, augmented)), f);
			}
		}
		const rate = treatment === "small-profits-rate" && sp ? sp.rate : r.mainRate;
		return {
			relief,
			part: {
				financialYear: part.financialYear,
				start: part.start,
				end: part.end,
				days: part.days,
				associatedCompanies,
				lowerLimit: roundHalfUp(lower),
				upperLimit: roundHalfUp(upper),
				profits,
				augmentedProfits: roundHalfUp(augmented),
				rateBasisPoints: rate,
				// Box 345 = box 335 x box 340, half a penny up (HMRC rule 9204).
				tax: roundHalfUp(frac(BigInt(profits) * BigInt(rate), 10_000n)),
				marginalRelief: roundHalfUp(relief),
				treatment,
			},
		};
	});
}

export function taxByFinancialYear(
	input: TaxByFinancialYearInput,
): FinancialYearPart[] {
	return exactParts(input).map((p) => p.part);
}

/** Marginal relief for the period (box 435): the exact parts added, then rounded once (Appendix B mscrdue). */
export function totalMarginalRelief(input: TaxByFinancialYearInput): Pence {
	return roundHalfUp(exactParts(input).reduce((t, p) => add(t, p.relief), frac(0)));
}
