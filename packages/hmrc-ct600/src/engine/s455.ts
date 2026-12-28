/**
 * Tax on loans to participators by close companies (CTA 2010 s455) and the
 * relief when they are repaid, released or written off (s458): the CT600A.
 *
 * - The rate is the dividend upper rate for the tax year in which the loan is
 *   made (s455(2); ITA 2007 s8(2)): 33.75% from 6 April 2022, 35.75% from
 *   6 April 2026 (FA 2026 s4; CTM61505).
 * - A repayment within nine months of the period end means the tax on it is
 *   not payable (s458(2); CTM61610); a later one gives relief nine months after
 *   the end of the period in which it is made (s458(5)).
 * - 30-day rule: where repayments of GBP 5,000 or more and new loans of GBP
 *   5,000 or more made in a later period fall within 30 days of each other,
 *   the repayments repay the new loans first and only the excess is relieved
 *   (s464ZA(1)-(2); CTM61630). The arrangements rule (s464ZA(3)) turns on
 *   intention, so a declared arrangement is refused rather than judged.
 * - CT600A figures are rounded half a penny up (HMRC rules for A20, A45, A70).
 */
import { addDays, dayNumber, monthsAfter } from "./dates.js";
import { floorPounds, mulDiv, pence } from "./money.js";
import type {
	LoansToParticipatorsInput,
	Pence,
	Period,
	Refusal,
	S455Repayment,
	S455Result,
	TraceEntry,
} from "./types.js";

/** s455 rates by the date the loan is made, basis points. */
export const S455_RATES: readonly { from: string; rate: number; citation: string }[] = [
	{
		from: "2010-04-01",
		rate: 2500,
		citation: "CTA 2010 s455(2) as enacted; CTM61505",
	},
	{
		from: "2016-04-06",
		rate: 3250,
		citation: "CTA 2010 s455(2); ITA 2007 s8(2) as amended by FA 2016 s5",
	},
	{
		from: "2022-04-06",
		rate: 3375,
		citation: "CTA 2010 s455(2); ITA 2007 s8(2) as amended by F(No.2)A 2021 s4",
	},
	{
		from: "2026-04-06",
		rate: 3575,
		citation: "CTA 2010 s455(2); ITA 2007 s8(2) as amended by FA 2026 s4; CTM61505",
	},
];

export function s455Rate(date: string): number {
	let rate = 0;
	for (const r of S455_RATES) if (date >= r.from) rate = r.rate;
	if (rate === 0)
		throw new RangeError(`no s455 rate tabulated for a loan made on ${date}`);
	return rate;
}

export function computeS455(
	period: Period,
	input: LoansToParticipatorsInput,
	refusals: Refusal[],
	trace: TraceEntry[],
): S455Result {
	const nineMonths = monthsAfter(period.end, 9);
	const returnDate = input.returnDate ?? undefined;
	if (input.replacementArrangements) {
		refusals.push({
			code: "loan-to-participator-rebooking",
			citation: "CTA 2010 s464ZA(3); CTM61635",
		});
	}
	const outstanding: { participator: string; amount: Pence }[] = [];
	const earlier: (S455Repayment & { rate: number })[] = [];
	const later: (S455Repayment & { rate: number })[] = [];
	const chargeByRate = new Map<number, Pence>();
	let releasedBeforeEnd = false;
	// New loans of later periods, per participator, consumed as they are matched.
	const advances = new Map<string, { date: string; left: Pence }[]>();
	for (const a of input.laterAdvances ?? []) {
		const list = advances.get(a.participator) ?? [];
		list.push({ date: a.date, left: pence(a.amount, "laterAdvances.amount") });
		advances.set(a.participator, list);
	}
	const within30 = (a: string, b: string): boolean =>
		Math.abs(dayNumber(a) - dayNumber(b)) <= 30;
	/** The part of a repayment s464ZA(1) matches to new loans, which is not relief for this loan. */
	const matched = (
		participator: string,
		date: string,
		amount: Pence,
		all: readonly { date: string; amount: Pence }[],
	): Pence => {
		const pool = (advances.get(participator) ?? [])
			.filter((a) => a.left > 0 && within30(a.date, date))
			.sort((x, y) => x.date.localeCompare(y.date));
		const repaidInWindow = all
			.filter((r) => within30(r.date, date))
			.reduce((s, r) => s + r.amount, 0);
		const advancedInWindow = pool.reduce((s, a) => s + a.left, 0);
		if (repaidInWindow < 5_000_00 || advancedInWindow < 5_000_00) return 0;
		let left = amount;
		for (const a of pool) {
			const take = Math.min(a.left, left);
			a.left -= take;
			left -= take;
			if (left === 0) break;
		}
		return amount - left;
	};
	for (const [i, loan] of input.loans.entries()) {
		const amount = pence(loan.amount, `loans[${i}].amount`);
		if (loan.date < period.start || loan.date > period.end) {
			refusals.push({
				code: "loan-to-participator-outside-period",
				citation: "CTA 2010 s455(1); CT600A part 1",
				detail: { loan: i, date: loan.date },
			});
			continue;
		}
		const rate = s455Rate(loan.date);
		const repayments = [...(loan.repayments ?? [])]
			.map((r) => ({ ...r, amount: pence(r.amount, `loans[${i}].repayment`) }))
			.sort((a, b) => a.date.localeCompare(b.date));
		const subject = repayments.filter((r) => !r.taxedAsIncome);
		// Effective repayment after the 30-day rule.
		const effective = repayments.map((r) => ({
			...r,
			amount: r.taxedAsIncome
				? r.amount
				: r.amount - matched(loan.participator, r.date, r.amount, subject),
		}));
		let atEnd = amount;
		for (const r of effective) if (r.date <= period.end) atEnd -= r.amount;
		if (repayments.some((r) => r.kind === "released" && r.date <= period.end))
			releasedBeforeEnd = true;
		atEnd = Math.max(floorPounds(atEnd), 0);
		if (atEnd === 0) continue;
		outstanding.push({ participator: loan.participator, amount: atEnd });
		chargeByRate.set(rate, (chargeByRate.get(rate) ?? 0) + atEnd);
		let left = atEnd;
		for (const r of effective) {
			if (r.date <= period.end || left <= 0) continue;
			if (returnDate && r.date > returnDate) continue;
			const value = Math.min(floorPounds(r.amount), left);
			if (value <= 0) continue;
			const entry = {
				participator: loan.participator,
				repaid: r.kind === "repaid" ? value : 0,
				released: r.kind === "released" ? value : 0,
				date: r.date,
				rate,
			};
			if (r.date <= nineMonths) {
				earlier.push(entry);
				left -= value;
			} else if (r.reliefDueNow) {
				later.push(entry);
				left -= value;
			}
		}
	}
	const taxAt = (groups: Map<number, Pence>): Pence => {
		let total = 0;
		for (const [rate, amount] of groups)
			total += mulDiv(amount, rate, 10_000, "half-up");
		return total;
	};
	const byRate = (
		entries: readonly (S455Repayment & { rate: number })[],
	): Map<number, Pence> => {
		const m = new Map<number, Pence>();
		for (const e of entries)
			m.set(e.rate, (m.get(e.rate) ?? 0) + e.repaid + e.released);
		return m;
	};
	const taxChargeable = taxAt(chargeByRate);
	const reliefEarlierDue = taxAt(byRate(earlier));
	const reliefLaterDue = taxAt(byRate(later));
	const taxPayable = Math.max(taxChargeable - (reliefEarlierDue + reliefLaterDue), 0);
	const citations = ["CTA 2010 s455", "CTA 2010 s458", "CTM61505", "CTM61610"];
	trace.push(
		{ id: "s455.taxChargeable", amount: taxChargeable, citations },
		{
			id: "s455.reliefEarlier",
			amount: reliefEarlierDue,
			citations: ["CTA 2010 s458(2)", "CTM61610"],
		},
		{
			id: "s455.reliefLater",
			amount: reliefLaterDue,
			citations: ["CTA 2010 s458(5)", "CTM61610"],
		},
		{
			id: "s455.taxPayable",
			amount: taxPayable,
			citations,
			from: ["s455.taxChargeable", "s455.reliefEarlier", "s455.reliefLater"],
		},
	);
	const strip = ({
		rate: _rate,
		...rest
	}: S455Repayment & { rate: number }): S455Repayment => rest;
	return {
		releasedBeforeEnd,
		loansOutstandingAtEnd: outstanding,
		totalLoans: outstanding.reduce((t, o) => t + o.amount, 0),
		taxChargeable,
		reliefEarlier: earlier.map(strip),
		reliefEarlierDue,
		reliefLater: later.map(strip),
		reliefLaterDue,
		taxPayable,
	};
}

/** s455 tax is due nine months and one day after the period end (s455(3); TMA 1970 s59D). */
export const s455DueDate = (period: Period): string =>
	addDays(monthsAfter(period.end, 9), 1);
