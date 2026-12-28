/**
 * A period of account longer than 12 months: split into accounting periods
 * and computed one after another.
 *
 * - An accounting period ends 12 months after it begins (CTA 2009 s10(1)(a)),
 *   so the first 12 months form one accounting period and the rest the next
 *   (CTM01510; CA11510 splits repeatedly for longer accounts).
 * - Trading profits of the period of account, as adjusted, are apportioned by
 *   days (CTA 2009 s52(3); CTA 2010 s1172; CTM01405). The engine apportions
 *   the accounts profit and each typed adjustment by days, so the adjusted
 *   profit of each part is the time-apportioned adjusted profit. Interest,
 *   property income, exempt distributions and turnover are apportioned the same
 *   way (s1172); a caller who can attribute them to the period they arise in
 *   should pass `byPeriod` overrides.
 * - Capital allowances are computed separately for each accounting period
 *   (CAA 2001 s6; CA11510): additions, disposals and participator loans go to
 *   the period whose dates contain them; pools and losses carried forward from
 *   one period are brought forward into the next.
 * - Every accounting period files 12 months after the end of the period of
 *   account (FA 1998 Sch 18 para 14(1)).
 */
import { computeCorporationTax } from "./compute.js";
import { addDays, daysInclusive, endOfMonthsFrom, minDate } from "./dates.js";
import { mulDiv, pence } from "./money.js";
import type {
	AddBack,
	CtInput,
	CtResult,
	Deduction,
	IsoDate,
	LoansToParticipatorsInput,
	Pence,
	Period,
	TraceEntry,
} from "./types.js";

export interface PeriodOfAccountInput extends Omit<
	CtInput,
	"qualifyingCharitableDonations" | "periodOfAccountEnd"
> {
	/** Qualifying charitable donations by the date paid, which decides the accounting period (CTA 2010 s189, s190). */
	qualifyingCharitableDonations?:
		| readonly { date: IsoDate; amount: Pence }[]
		| null
		| undefined;
	/** Figures known per accounting period, replacing the time apportionment for that period. */
	byPeriod?:
		| readonly Partial<
				Pick<CtInput, "nonTradingIncome" | "exemptDistributions" | "turnover">
		  >[]
		| null
		| undefined;
}

export interface PeriodOfAccountResult {
	periods: readonly { input: CtInput; result: CtResult }[];
	/** How each amount was shared out. */
	apportionment: readonly TraceEntry[];
}

/** The accounting periods of a period of account (CTA 2009 s10(1)(a)). */
export function accountingPeriodsOf(period: Period): Period[] {
	const out: Period[] = [];
	let start = period.start;
	while (start <= period.end) {
		const end = minDate(endOfMonthsFrom(start, 12), period.end);
		out.push({ start, end });
		start = addDays(end, 1);
	}
	return out;
}

/** Shares `amount` by days, half a penny up, the last part taking the remainder so the parts add up. */
export function apportionByDays(
	amount: Pence,
	parts: readonly Period[],
	whole: Period,
): Pence[] {
	const total = daysInclusive(whole.start, whole.end);
	let given = 0;
	return parts.map((p, i) => {
		if (i === parts.length - 1) return amount - given;
		const share = mulDiv(amount, daysInclusive(p.start, p.end), total, "half-up");
		given += share;
		return share;
	});
}

const inPeriod = (date: IsoDate, p: Period): boolean =>
	date >= p.start && date <= p.end;

export function computePeriodOfAccount(
	input: PeriodOfAccountInput,
): PeriodOfAccountResult {
	const whole = input.period;
	const parts = accountingPeriodsOf(whole);
	const apportionment: TraceEntry[] = [];
	const cite = ["CTA 2009 s52(3)", "CTA 2010 s1172", "CTM01405"];
	const share = (
		id: string,
		amount: Pence | null | undefined,
		allowNegative = false,
	): Pence[] => {
		const shares = apportionByDays(
			pence(amount, id, { allowNegative }),
			parts,
			whole,
		);
		shares.forEach((s, i) =>
			apportionment.push({
				id: `${id}.period${i + 1}`,
				amount: s,
				citations: cite,
			}),
		);
		return shares;
	};
	const pbt = share(
		"accountingProfitBeforeTax",
		input.accountingProfitBeforeTax,
		true,
	);
	const addBacks = (input.addBacks ?? []).map((a, k) =>
		share(`addBacks.${k}.${a.kind}`, a.amount),
	);
	const deductions = (input.deductions ?? []).map((d, k) =>
		share(`deductions.${k}.${d.kind}`, d.amount),
	);
	const interest = share(
		"nonTradingIncome.interest",
		input.nonTradingIncome?.interest,
	);
	const property = share(
		"nonTradingIncome.propertyBusinessProfit",
		input.nonTradingIncome?.propertyBusinessProfit,
		true,
	);
	const fii = share("exemptDistributions", input.exemptDistributions);
	const turnover =
		input.turnover === null || input.turnover === undefined
			? undefined
			: share("turnover", input.turnover);

	const periods: { input: CtInput; result: CtResult }[] = [];
	let carried:
		| {
				main: Pence;
				special: Pence;
				srFya: Pence;
				pools: CtInput["capitalAllowances"];
		  }
		| undefined;
	let lossesCarried: { pre: Pence; post: Pence } | undefined;
	parts.forEach((p, i) => {
		const ca = input.capitalAllowances;
		const loans: LoansToParticipatorsInput | undefined = input.loansToParticipators
			? {
					...input.loansToParticipators,
					loans: input.loansToParticipators.loans.filter((l) =>
						inPeriod(l.date, p),
					),
				}
			: undefined;
		const override = input.byPeriod?.[i] ?? {};
		const apInput: CtInput = {
			period: p,
			accountingProfitBeforeTax: pbt[i] ?? 0,
			addBacks: (input.addBacks ?? []).map((a, k): AddBack => ({
				...a,
				amount: addBacks[k]?.[i] ?? 0,
			})),
			deductions: (input.deductions ?? []).map((d, k): Deduction => ({
				...d,
				amount: deductions[k]?.[i] ?? 0,
			})),
			capitalAllowances: {
				...ca,
				additions: (ca?.additions ?? []).filter((a) => inPeriod(a.date, p)),
				disposals: (ca?.disposals ?? []).filter((d) => inPeriod(d.date, p)),
				...(i === 0
					? {}
					: {
							mainPoolBroughtForward: carried?.main ?? 0,
							specialRatePoolBroughtForward: carried?.special ?? 0,
							specialRateFyaBalanceBroughtForward: carried?.srFya ?? 0,
							singleAssetPools: carried?.pools?.singleAssetPools ?? [],
						}),
			},
			losses: {
				...input.losses,
				...(i === 0
					? {}
					: {
							broughtForwardPre2017: lossesCarried?.pre ?? 0,
							broughtForwardPost2017: lossesCarried?.post ?? 0,
						}),
			},
			nonTradingIncome: override.nonTradingIncome ?? {
				interest: interest[i] ?? 0,
				propertyBusinessProfit: property[i] ?? 0,
			},
			qualifyingCharitableDonations: (input.qualifyingCharitableDonations ?? [])
				.filter((d) => inPeriod(d.date, p))
				.reduce((t, d) => t + d.amount, 0),
			associatedCompanies: input.associatedCompanies,
			exemptDistributions: override.exemptDistributions ?? fii[i] ?? 0,
			...(loans && loans.loans.length > 0 ? { loansToParticipators: loans } : {}),
			largeInPreviousPeriod: input.largeInPreviousPeriod ?? null,
			turnover: override.turnover ?? turnover?.[i] ?? null,
			periodOfAccountEnd: whole.end,
			outOfScope: input.outOfScope ?? null,
		};
		const result = computeCorporationTax(apInput);
		periods.push({ input: apInput, result });
		if (result.status === "computed") {
			const c = result.capitalAllowances;
			carried = {
				main: c.mainPool.carriedForward,
				special: c.specialRatePool.carriedForward,
				srFya: c.specialRateFyaBalanceCarriedForward,
				pools: {
					// A pool lives until its disposal or cut-off, at nil too
					// (CAA 2001 s65(1), s86(2)).
					singleAssetPools: c.singleAssetPools
						.filter((s) => s.status === "open")
						.map((s) => ({
							id: s.id,
							kind: "short-life-asset" as const,
							writtenDownValue: s.carriedForward,
							cutOff: s.cutOff,
						})),
				},
			};
			lossesCarried = {
				pre: result.losses.carriedForwardPre2017,
				post: result.losses.carriedForwardPost2017,
			};
		}
	});
	apportionment.push({
		id: "accountingPeriods",
		amount: parts.length,
		citations: ["CTA 2009 s10(1)(a)", "CTM01510", "CAA 2001 s6", "CA11510"],
	});
	return { periods, apportionment };
}
