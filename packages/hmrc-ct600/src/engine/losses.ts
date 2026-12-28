/**
 * Trading losses and the profits chain of the CT600, boxes 155 to 315, in
 * whole pounds.
 *
 * Order of deduction from total profits (CTA 2010 s4(2) step 2): this
 * period's own loss (s37(3)(a)), losses carried forward against total profits
 * (s45A), a later period's loss carried back (s37(3)(b)), then qualifying
 * charitable donations, which come after every other relief except group
 * relief and cannot reduce profits below nil (s189(2)-(3)).
 *
 * Carried-forward losses are restricted to the deductions allowance plus half
 * the profits above it (CTA 2010 Part 7ZA: s269ZB for profits of the trade,
 * s269ZD for total profits; CTM05010, CTM05260). The allowance is GBP 5m for a
 * company not in a group, reduced for a period under 12 months (s269ZW;
 * CTM05130). In-year reliefs (this period's s37 claim) come off before the
 * qualifying profits are measured (s269ZF(3) step 2; CTM05060).
 */
import { daysInclusive, endOfMonthsFrom } from "./dates.js";
import { floorPounds, mulDiv, pence } from "./money.js";
import type {
	LossesInput,
	LossesResult,
	Pence,
	Period,
	Refusal,
	TraceEntry,
} from "./types.js";

export const DEDUCTIONS_ALLOWANCE = 5_000_000_00;

export interface ProfitsChainInput {
	period: Period;
	/** Trading profit after capital allowances, pence (negative for a loss). */
	tradingResult: Pence;
	interest: Pence;
	propertyBusinessProfit: Pence;
	qualifyingCharitableDonations: Pence;
	losses: LossesInput | null | undefined;
}

export interface ProfitsChain {
	b155: Pence;
	b160: Pence;
	b165: Pence;
	b170: Pence;
	b190: Pence;
	b235: Pence;
	b275: Pence;
	b280: boolean;
	b285: Pence;
	b295: Pence;
	b300: Pence;
	b305: Pence;
	b315: Pence;
	/** Qualifying donations that found no profits (box 845). */
	excessDonations: Pence;
	losses: LossesResult;
}

/** The deductions allowance for the period: GBP 5m, reduced by days / 365 for a period under 12 months (s269ZW(3); CTM05130). */
export function deductionsAllowance(
	period: Period,
	allocated: Pence | null | undefined,
): Pence {
	if (allocated !== null && allocated !== undefined)
		return pence(allocated, "losses.deductionsAllowance");
	if (endOfMonthsFrom(period.start, 12) === period.end) return DEDUCTIONS_ALLOWANCE;
	return mulDiv(
		DEDUCTIONS_ALLOWANCE,
		daysInclusive(period.start, period.end),
		365,
		"down",
	);
}

/** Relevant maximum: the allowance plus 50% of the qualifying profits above it (s269ZB(5), s269ZD(4)). */
export function relevantMaximum(qualifyingProfits: Pence, allowance: Pence): Pence {
	if (qualifyingProfits <= allowance) return Math.max(qualifyingProfits, 0);
	return allowance + mulDiv(qualifyingProfits - allowance, 50, 100, "down");
}

/**
 * Every figure entering the chain is rounded to whole pounds, down: profits
 * and income because HMRC accepts whole pounds and the form has no pence;
 * reliefs because a claim may always be for less than the maximum.
 */
export function profitsChain(
	input: ProfitsChainInput,
	refusals: Refusal[],
	trace: TraceEntry[],
): ProfitsChain {
	const l = input.losses ?? {};
	const pre2017 = floorPounds(
		pence(l.broughtForwardPre2017, "losses.broughtForwardPre2017"),
	);
	const post2017 = floorPounds(
		pence(l.broughtForwardPost2017, "losses.broughtForwardPost2017"),
	);
	const laterLoss = floorPounds(
		pence(l.carriedBackFromLaterPeriod, "losses.carriedBackFromLaterPeriod"),
	);
	const carryBackRoom = floorPounds(
		pence(l.carryBackAvailableProfits, "losses.carryBackAvailableProfits"),
	);
	const allowance = deductionsAllowance(input.period, l.deductionsAllowance);

	const b155 = input.tradingResult > 0 ? floorPounds(input.tradingResult) : 0;
	const arising = input.tradingResult < 0 ? floorPounds(-input.tradingResult) : 0;
	const b170 = floorPounds(input.interest);
	const b190 = floorPounds(input.propertyBusinessProfit);
	const qcd = floorPounds(input.qualifyingCharitableDonations);

	// s37(3)(a): this period's loss against this period's total profits.
	const totalBeforeLosses = b155 + b170 + b190;
	const currentYearClaim = Boolean(l.currentYearClaim);
	const usedCurrentYear = currentYearClaim ? Math.min(arising, totalBeforeLosses) : 0;

	// Unrestricted use first, then Part 7ZA.
	let b160 = Math.min(pre2017, b155);
	const qualifyingTotal = totalBeforeLosses - b160 - usedCurrentYear;
	const roomForPost = Math.max(qualifyingTotal - qcd, 0);
	const claim = l.post2017Claim;
	// "maximum" leaves room for qualifying donations, which are lost otherwise;
	// a stated amount is claimed as stated, up to the profits.
	let post =
		typeof claim === "number"
			? Math.min(
					post2017,
					Math.max(qualifyingTotal, 0),
					floorPounds(pence(claim, "losses.post2017Claim")),
				)
			: Math.min(post2017, roomForPost);

	const restrictionBites = b160 + post > allowance;
	if (restrictionBites) {
		if (b160 > 0 && post > 0) {
			refusals.push({
				code: "loss-restriction-both-streams",
				citation:
					"CTA 2010 s269ZB, s269ZD, s269ZZ (allocation of the deductions allowance); CTM05080",
				detail: { allowance },
			});
		} else if (qcd > 0) {
			// Whether donations are an in-year relief for s269ZF is not settled by any
			// HMRC example; refuse rather than guess.
			refusals.push({
				code: "loss-restriction-with-donations",
				citation: "CTA 2010 s269ZF(3) step 2, s189",
				detail: { allowance },
			});
		} else if (b160 > 0) {
			// Trading profits stream only (s269ZB): relevant trading profits are box 155.
			b160 = Math.min(b160, floorPounds(relevantMaximum(b155, allowance)));
		} else {
			// Total profits stream only (s269ZD): qualifying profits after in-year reliefs.
			post = Math.min(
				post,
				floorPounds(
					relevantMaximum(totalBeforeLosses - usedCurrentYear, allowance),
				),
			);
		}
	}
	trace.push({
		id: "losses.deductionsAllowance",
		amount: allowance,
		citations: ["CTA 2010 s269ZW", "CTM05130"],
	});

	const b165 = b155 - b160;
	const b235 = b165 + b170 + b190;
	const afterPost = b235 - usedCurrentYear - post;
	// A later period's loss carried back (s37(3)(b)) reduces what is left, donations come after.
	const usedFromLater = Math.min(laterLoss, Math.max(afterPost, 0));
	const b275 = usedCurrentYear + usedFromLater;
	const b285 = post;
	const b295 = b275 + b285;
	const b300 = b235 - b295;
	const b305 = Math.min(qcd, b300);
	const b315 = b300 - b305;

	// s37(3)(b): what is left of this period's loss after the current-year claim
	// goes back against the previous 12 months, if claimed (only after (a)).
	const leftAfterCurrent = arising - usedCurrentYear;
	const carriedBack = currentYearClaim
		? Math.min(leftAfterCurrent, carryBackRoom)
		: 0;
	const lossesResult: LossesResult = {
		arising,
		usedPre2017: b160,
		usedPost2017: b285,
		usedCurrentYear,
		usedFromLaterPeriod: usedFromLater,
		carriedBack,
		deductionsAllowance: allowance,
		carriedForwardPre2017: pre2017 - b160,
		carriedForwardPost2017: post2017 - b285 + (leftAfterCurrent - carriedBack),
	};

	trace.push(
		{
			id: "losses.arising",
			amount: arising,
			citations: ["CTA 2010 s37", "CTA 2010 s45A"],
			from: ["trading.result"],
		},
		{
			id: "losses.usedPre2017",
			amount: b160,
			citations: ["CTA 2010 s45", "CTA 2010 s269ZB", "CTM04100"],
		},
		{
			id: "losses.usedCurrentYear",
			amount: usedCurrentYear,
			citations: ["CTA 2010 s37(3)(a)", "CTM04505"],
		},
		{
			id: "losses.usedPost2017",
			amount: b285,
			citations: ["CTA 2010 s45A", "CTA 2010 s269ZD", "CTM04115", "CTM05260"],
		},
		{
			id: "losses.usedFromLaterPeriod",
			amount: usedFromLater,
			citations: ["CTA 2010 s37(3)(b)", "CTM04510"],
		},
		{
			id: "losses.carriedBack",
			amount: carriedBack,
			citations: ["CTA 2010 s37(3)(b)", "CTM04505"],
		},
		{
			id: "losses.carriedForwardPre2017",
			amount: lossesResult.carriedForwardPre2017,
			citations: ["CTA 2010 s45"],
		},
		{
			id: "losses.carriedForwardPost2017",
			amount: lossesResult.carriedForwardPost2017,
			citations: ["CTA 2010 s45A"],
		},
		{
			id: "profits.total",
			amount: b235,
			citations: ["CTA 2010 s4(2)"],
			from: ["trading.profit", "nonTrading.interest", "nonTrading.property"],
		},
		{
			id: "profits.qualifyingDonations",
			amount: b305,
			citations: ["CTA 2010 s189"],
		},
		{
			id: "profits.taxableTotal",
			amount: b315,
			citations: ["CTA 2010 s4(2)"],
			from: ["profits.total"],
		},
	);
	return {
		b155,
		b160,
		b165,
		b170,
		b190,
		b235,
		b275,
		b280: usedFromLater > 0,
		b285,
		b295,
		b300,
		b305,
		b315,
		excessDonations: qcd - b305,
		losses: lossesResult,
	};
}
