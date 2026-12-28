/**
 * When the tax is due and when the return is due, and whether the company
 * pays by quarterly instalments.
 *
 * - Normal due date: the day after nine months from the period end (TMA 1970
 *   s59D(1)).
 * - Filing date: 12 months from the end of the period of account (FA 1998
 *   Sch 18 para 14(1)).
 * - Large: augmented profits above GBP 1.5m; very large: above GBP 20m; both
 *   divided by one plus the associated companies and reduced for a short
 *   period (SI 1998/3175 reg 3(1), (2), (6)-(8), (10)). A large company is not
 *   treated as large when its liability is GBP 10,000 or less (reg 3(4)), or
 *   for its first year of being large if profits do not exceed GBP 10m and it
 *   was not large in the previous 12 months (reg 3(5)). The engine flags
 *   instalment payers (boxes 630, 631) and refuses to schedule instalments.
 */
import { addDays, daysInclusive, endOfMonthsFrom, monthsAfter } from "./dates.js";
import { mulDiv } from "./money.js";
import type {
	InstalmentStatus,
	IsoDate,
	PaymentResult,
	Pence,
	Period,
} from "./types.js";

const LARGE = 1_500_000_00;
const VERY_LARGE = 20_000_000_00;
const FIRST_YEAR = 10_000_000_00;
const DE_MINIMIS = 10_000_00;

export function computePayment(args: {
	period: Period;
	augmentedProfits: Pence;
	associatedCompanies: number;
	/** Corporation tax and s455 tax for the period (reg 2 "total liability"). */
	totalLiability: Pence;
	largeInPreviousPeriod: boolean;
	periodOfAccountEnd?: IsoDate | null | undefined;
	hasS455: boolean;
}): PaymentResult {
	const { period } = args;
	const twelve = endOfMonthsFrom(period.start, 12) === period.end;
	const days = daysInclusive(period.start, period.end);
	const scale = (amount: Pence): Pence =>
		mulDiv(
			amount,
			twelve ? 1 : days,
			(twelve ? 1 : 365) * (1 + args.associatedCompanies),
			"down",
		);
	let instalments: InstalmentStatus = "not-large";
	if (args.augmentedProfits > scale(VERY_LARGE)) instalments = "very-large";
	else if (args.augmentedProfits > scale(LARGE)) {
		const deMinimis = mulDiv(
			DE_MINIMIS,
			twelve ? 1 : days,
			twelve ? 1 : 365,
			"down",
		);
		if (args.totalLiability <= deMinimis) instalments = "not-large";
		else if (
			!args.largeInPreviousPeriod &&
			args.augmentedProfits <= scale(FIRST_YEAR)
		)
			instalments = "large-first-year-exempt";
		else instalments = "large";
	}
	const normalDueDate = addDays(monthsAfter(period.end, 9), 1);
	const result: PaymentResult = {
		normalDueDate,
		filingDeadline: monthsAfter(args.periodOfAccountEnd ?? period.end, 12),
		instalments,
	};
	if (instalments === "large" || instalments === "very-large") {
		result.instalmentRefusal = {
			code: "quarterly-instalments",
			citation:
				instalments === "large"
					? "SI 1998/3175 reg 3, reg 5; CTM92520"
					: "SI 1998/3175 reg 3(2), reg 5A; CTM92805",
		};
	}
	if (args.hasS455) result.s455DueDate = normalDueDate;
	return result;
}
