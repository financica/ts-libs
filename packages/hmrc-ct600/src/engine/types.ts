/**
 * Input and output types of the corporation tax computation engine.
 *
 * Every amount is an integer number of pence (a safe integer). Dates are ISO
 * `YYYY-MM-DD` strings, inclusive at both ends. The engine never reads the
 * clock, the network or the file system: the same input always gives the same
 * output.
 */

/** An ISO calendar date, `YYYY-MM-DD`. */
export type IsoDate = string;

/** An integer amount of pence. */
export type Pence = number;

/** An accounting period, first and last day inclusive (CTA 2009 s9, s10). */
export interface Period {
	start: IsoDate;
	end: IsoDate;
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

/**
 * Adjustments that are added back to the accounting profit before tax because
 * the expense is not deductible in computing trading profits.
 */
export type AddBackKind =
	/** Depreciation of tangible fixed assets: capital (CTA 2009 s53); relief comes through capital allowances. */
	| "depreciation"
	/**
	 * Amortisation of intangible assets that is not a deductible debit under
	 * CTA 2009 Part 8 (pre-2002 assets, or goodwill restricted by s816A). The
	 * caller asserts the amount is non-deductible; anything else about
	 * intangibles is refused (`intangible-fixed-assets`).
	 */
	| "amortisation"
	/** Accounting loss on disposal of plant and machinery: capital (CTA 2009 s53); disposal value goes to the pool. */
	| "loss-on-disposal"
	/** Business entertainment and gifts (CTA 2009 s1298). */
	| "client-entertaining"
	/** Fines and penalties (BIM42515: not incurred wholly and exclusively for the trade, CTA 2009 s54). */
	| "fines-and-penalties"
	/** Donations to political parties (CTA 2009 s54, BIM47405). */
	| "political-donations"
	/**
	 * Charitable donations charged in the accounts. They are not trading
	 * expenses; when they are qualifying charitable donations they are relieved
	 * against total profits (CTA 2010 Part 6) through `qualifyingCharitableDonations`.
	 */
	| "charitable-donations"
	/** Capital expenditure written off in the accounts (CTA 2009 s53); claim it through capital allowances. */
	| "capital-expenditure-expensed"
	/** Expenses of a non-trade activity charged in the accounts (CTA 2009 s54), for example property costs. */
	| "non-trade-expense";

/** Adjustments deducted from the accounting profit before tax. */
export type DeductionKind =
	/** Accounting profit on disposal of plant and machinery: capital, not a trading receipt; disposal value goes to the pool. */
	| "profit-on-disposal"
	/** Income that is not taxable at all, for example UK dividends exempt under CTA 2009 Part 9A. */
	| "non-taxable-income"
	/** Interest receivable included in the accounts, taxed as non-trading loan relationship credits instead (CTA 2009 s299). */
	| "interest-receivable"
	/** Rental income included in the accounts, taxed as property business income instead (CTA 2009 s209). */
	| "property-income";

export interface AddBack {
	kind: AddBackKind;
	/** A positive amount in pence. */
	amount: Pence;
	/** Free text shown to people; never interpreted by the engine. */
	note?: string | null | undefined;
}

export interface Deduction {
	kind: DeductionKind;
	/** A positive amount in pence. */
	amount: Pence;
	note?: string | null | undefined;
}

/** Kinds of plant and machinery expenditure the engine allocates. */
export type AssetKind =
	/** General plant and machinery: main pool (CAA 2001 s11). */
	| "plant-and-machinery"
	/** Integral features of a building (CAA 2001 s33A): special rate expenditure (s104A(1)(e)). */
	| "integral-feature"
	/** Long-life assets (CAA 2001 s90): special rate expenditure (s104A(1)(b)). */
	| "long-life-asset"
	/** Thermal insulation of a building (CAA 2001 s28): special rate expenditure (s104A(1)(a)). */
	| "thermal-insulation"
	/** Solar panels: special rate expenditure (s104A(1)(g)). */
	| "solar-panels"
	/** A car (CAA 2001 s268A): no AIA (s38B), no full expensing (s46(2)); pool by CO2 (s104AA). */
	| "car";

export interface AssetAddition {
	/** Caller's identifier, echoed in the trace and used to match a disposal. */
	id: string;
	kind: AssetKind;
	/** Date the expenditure is incurred (CAA 2001 s5). */
	date: IsoDate;
	/** Qualifying expenditure, in pence. */
	cost: Pence;
	/** True when the asset is unused and not second-hand (required for full expensing and the car FYA). */
	newAndUnused: boolean;
	/** Cars only: CO2 emissions in g/km (CAA 2001 s268C). */
	co2GramsPerKm?: number | null | undefined;
	/**
	 * True when the asset is provided for leasing. Full expensing and the 50%
	 * special rate allowance exclude plant for leasing (CAA 2001 s46(2)
	 * general exclusion 6) unless it is background plant (s46(4A)); from
	 * 1 January 2026 main rate plant leased for use within the UK charge to
	 * tax gets the 40% allowance instead (s45U, s46(4B); CA23195B). The engine
	 * refuses such additions rather than decide either test.
	 */
	forLeasing?: boolean | null | undefined;
	/**
	 * Short-life asset election (CAA 2001 s83, s85): the expenditure goes to
	 * its own single asset pool (s86(1)) after the AIA and first-year
	 * allowances it qualifies for, as for any other plant (s58(4A), s58(5)).
	 * Only main rate plant and machinery can be elected: cars, special rate
	 * expenditure and plant for leasing are ruled out (s84), and refused.
	 */
	shortLifeAsset?: boolean | null | undefined;
}

/** Where a disposed asset sits for capital allowance purposes. */
export type DisposalPool =
	| "main"
	| "special-rate"
	/** An asset on which full expensing (100% FYA, CAA 2001 s45S(2)) was claimed in an earlier period. */
	| "full-expensing"
	/** An asset on which the 50% special rate FYA (CAA 2001 s45S(3)) was claimed in an earlier period. */
	| "special-rate-fya"
	/** A single asset pool brought forward; `singleAssetPoolId` names it. */
	| "single-asset";

export interface AssetDisposal {
	id: string;
	date: IsoDate;
	/** Disposal value (CAA 2001 s61), capped by the engine at `originalCost` (s62). */
	proceeds: Pence;
	/** Original qualifying expenditure, for the s62 cap. */
	originalCost: Pence;
	pool: DisposalPool;
	singleAssetPoolId?: string | null | undefined;
	/**
	 * For `full-expensing` and `special-rate-fya`: the expenditure on which the
	 * first-year allowance was claimed, when it was claimed on part of the cost
	 * only. Defaults to `originalCost` (relevant proportion 1, or one half;
	 * CAA 2001 s59A, s59B).
	 */
	firstYearAllowanceClaimedOn?: Pence | null | undefined;
}

export interface SingleAssetPoolBroughtForward {
	id: string;
	/** Short-life asset (CAA 2001 s86). */
	kind: "short-life-asset";
	/** Tax written-down value brought forward (may be nil: the pool lives until disposal or the cut-off). */
	writtenDownValue: Pence;
	/**
	 * The relevant cut-off (CAA 2001 s86(3)): the eighth anniversary of the
	 * end of the chargeable period in which the expenditure was incurred
	 * (fourth for expenditure before 1 April 2011). `shortLifeAssetCutOff`
	 * computes it; the engine reports it on each pool it carries forward.
	 */
	cutOff: IsoDate;
}

export interface CapitalAllowancesInput {
	/** Tax written-down value brought forward in the main pool. */
	mainPoolBroughtForward?: Pence | null | undefined;
	/** Tax written-down value brought forward in the special rate pool. */
	specialRatePoolBroughtForward?: Pence | null | undefined;
	singleAssetPools?: readonly SingleAssetPoolBroughtForward[] | null | undefined;
	additions?: readonly AssetAddition[] | null | undefined;
	disposals?: readonly AssetDisposal[] | null | undefined;
	/**
	 * Balance of special rate expenditure on which the 50% first-year
	 * allowance was claimed in the previous period, pooled now (CA23230,
	 * CA23174AB): it joins the special rate pool this period.
	 */
	specialRateFyaBalanceBroughtForward?: Pence | null | undefined;
	/**
	 * The share of the annual investment allowance this company takes when it
	 * shares one with related companies (CAA 2001 s51E to s51N). Defaults to the
	 * full limit for the period; may not exceed it.
	 */
	annualInvestmentAllowanceAllocated?: Pence | null | undefined;
}

export interface LossesInput {
	/**
	 * Trading losses brought forward that arose before 1 April 2017: deducted
	 * from profits of the same trade only (CTA 2010 s45).
	 */
	broughtForwardPre2017?: Pence | null | undefined;
	/**
	 * Trading losses brought forward that arose on or after 1 April 2017:
	 * relievable against total profits on a claim (CTA 2010 s45A).
	 */
	broughtForwardPost2017?: Pence | null | undefined;
	/**
	 * How much of the s45A losses to claim. `"maximum"` (the default) claims as
	 * much as the profits allow while leaving room for qualifying charitable
	 * donations, which cannot be carried forward (CTA 2010 s189).
	 */
	post2017Claim?: "maximum" | Pence | null | undefined;
	/**
	 * Claim the current-period trading loss against total profits of this
	 * period (CTA 2010 s37(3)(a)). Required before any carry-back.
	 */
	currentYearClaim?: boolean | null | undefined;
	/**
	 * For a carry-back claim under s37(3)(b): the total profits of the previous
	 * 12 months still available for relief (after their own reliefs, before
	 * qualifying charitable donations). The engine reports the amount carried
	 * back; the earlier return is amended with it.
	 */
	carryBackAvailableProfits?: Pence | null | undefined;
	/**
	 * Loss of a later accounting period carried back into this one under
	 * s37(3)(b) (box 275 with box 280).
	 */
	carriedBackFromLaterPeriod?: Pence | null | undefined;
	/**
	 * The deductions allowance allocated to this company when it is in a group
	 * (CTA 2010 s269ZR). Defaults to the non-group allowance (s269ZW).
	 */
	deductionsAllowance?: Pence | null | undefined;
}

export interface NonTradingIncomeInput {
	/** Non-trading loan relationship credits: interest receivable (CTA 2009 s299, box 170). */
	interest?: Pence | null | undefined;
	/** Profits of a UK property business (CTA 2009 s209, box 190). A loss is refused. */
	propertyBusinessProfit?: Pence | null | undefined;
}

export interface LoanRepayment {
	date: IsoDate;
	amount: Pence;
	/** A repayment, or a release or write-off (CTA 2010 s458(1)). */
	kind: "repaid" | "released";
	/**
	 * For a repayment more than nine months after the period end: the caller
	 * confirms that the relief is due by the date the return is made, that is
	 * nine months have passed since the end of the accounting period in which
	 * the repayment was made (s458(5); CTM61610). Without it the repayment is
	 * left for a later claim and the s455 tax stays payable.
	 */
	reliefDueNow?: boolean | null | undefined;
	/**
	 * The repayment is itself taxed as the participator's income (a dividend or
	 * salary credited to the loan account), which takes it outside the 30-day
	 * rule (CTA 2010 s464ZA(6); CTM61642).
	 */
	taxedAsIncome?: boolean | null | undefined;
}

/** A loan or advance made by a close company to a participator in this accounting period (CTA 2010 s455). */
export interface ParticipatorLoan {
	/** Name of the participator, shown on CT600A. */
	participator: string;
	/** Date the loan was made; it sets the rate (s455(2)). */
	date: IsoDate;
	amount: Pence;
	/** Repayments, releases and write-offs of this loan, in any order. */
	repayments?: readonly LoanRepayment[] | null | undefined;
}

export interface LoansToParticipatorsInput {
	/** Every loan made in this accounting period. */
	loans: readonly ParticipatorLoan[];
	/**
	 * New loans to the same participators made in a later accounting period,
	 * for the 30-day rule (CTA 2010 s464ZA(1)-(2); CTM61630).
	 */
	laterAdvances?:
		| readonly { participator: string; date: IsoDate; amount: Pence }[]
		| null
		| undefined;
	/**
	 * Whether arrangements exist for replacement loans after a repayment while
	 * GBP 15,000 or more was owed (s464ZA(3); CTM61635). The engine refuses
	 * when true rather than judge the matching.
	 */
	replacementArrangements?: boolean | null | undefined;
	/** The date the return is made; repayments after it are not relieved on it. */
	returnDate?: IsoDate | null | undefined;
}

/**
 * Things the engine does not compute. Declaring any of them makes the
 * computation refuse, with the reason, rather than produce a wrong return.
 */
export type OutOfScopeFeature =
	| "group-relief"
	| "consortium-relief"
	| "research-and-development"
	| "patent-box"
	| "creative-industries"
	| "controlled-foreign-companies"
	| "transfer-pricing-adjustment"
	| "overseas-permanent-establishment"
	| "double-tax-relief"
	| "charity"
	| "investment-company"
	| "ring-fence-trade"
	| "bank"
	| "residential-property-developer"
	| "loan-relationships"
	| "intangible-fixed-assets"
	| "chargeable-gains"
	| "northern-ireland"
	| "tonnage-tax"
	| "non-uk-resident"
	| "close-investment-holding-company"
	| "trade-ceased"
	| "structures-and-buildings-allowance"
	| "other-capital-allowances";

export interface CtInput {
	period: Period;
	/** Profit (or loss, negative) before tax per the accounts, in pence. */
	accountingProfitBeforeTax: Pence;
	addBacks?: readonly AddBack[] | null | undefined;
	deductions?: readonly Deduction[] | null | undefined;
	capitalAllowances?: CapitalAllowancesInput | null | undefined;
	losses?: LossesInput | null | undefined;
	nonTradingIncome?: NonTradingIncomeInput | null | undefined;
	/** Qualifying charitable donations paid in the period (CTA 2010 s189, box 305). */
	qualifyingCharitableDonations?: Pence | null | undefined;
	/**
	 * Number of associated companies in the accounting period (CTA 2010 s18E,
	 * s25; box 326). Association is tested for the accounting period as a
	 * whole, so one number serves both financial years.
	 */
	associatedCompanies: number;
	/** Exempt distributions from non-group companies, for augmented profits (CTA 2010 s18L, box 620). */
	exemptDistributions?: Pence | null | undefined;
	loansToParticipators?: LoansToParticipatorsInput | null | undefined;
	/**
	 * Whether the company was large for instalment purposes in the previous 12
	 * months (SI 1998/3175 reg 3(3)); only matters when it is large now.
	 */
	largeInPreviousPeriod?: boolean | null | undefined;
	/** Turnover from the trade (box 145), for the return only. */
	turnover?: Pence | null | undefined;
	/**
	 * End of the period of account the accounting period belongs to, when it
	 * is longer than 12 months: sets the filing deadline (FA 1998 Sch 18 para 14).
	 */
	periodOfAccountEnd?: IsoDate | null | undefined;
	/** Features present in the company's affairs that the engine does not handle. */
	outOfScope?: readonly OutOfScopeFeature[] | null | undefined;
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

/** Why the engine will not compute a return. */
export type RefusalCode =
	| OutOfScopeFeature
	| "period-longer-than-12-months"
	| "period-ends-before-fy2023"
	| "period-beyond-enacted-rates"
	| "leased-asset"
	| "unsupported-car-emissions"
	| "property-business-loss"
	| "loss-restriction-both-streams"
	| "loss-restriction-with-donations"
	| "loan-to-participator-rebooking"
	| "loan-to-participator-outside-period"
	| "aia-allocation-exceeds-limit"
	| "quarterly-instalments"
	| "invalid-period"
	| "disposal-pool-unknown"
	| "short-life-asset-ruled-out";

export interface Refusal {
	code: RefusalCode;
	/** The legislation or guidance that puts the case outside scope. */
	citation: string;
	/** Machine-readable specifics (an asset id, a date), never prose. */
	detail?: Readonly<Record<string, string | number>>;
}

/** One computed figure and the rule that produced it. */
export interface TraceEntry {
	/** Stable identifier, for example `trading.adjustedProfit`. */
	id: string;
	amount: Pence;
	/** Statute and guidance the figure rests on. */
	citations: readonly string[];
	/** The figures this one was computed from, by trace id. */
	from?: readonly string[];
}

export interface FinancialYearPart {
	/** The financial year, named by the calendar year it starts in (FY2025 starts 1 April 2025). */
	financialYear: number;
	start: IsoDate;
	end: IsoDate;
	days: number;
	associatedCompanies: number;
	/** Lower and upper limits for this part, after division and time apportionment (CTA 2010 s18D). */
	lowerLimit: Pence;
	upperLimit: Pence;
	/** Taxable total profits apportioned to this part (whole pounds, in pence). */
	profits: Pence;
	/** Augmented profits apportioned to this part. */
	augmentedProfits: Pence;
	/** The rate applied to `profits`, in hundredths of a percent (1900 = 19%). */
	rateBasisPoints: number;
	tax: Pence;
	marginalRelief: Pence;
	treatment: "small-profits-rate" | "marginal-relief" | "main-rate";
}

export type CapitalAllowanceKind =
	| "aia"
	| "full-expensing"
	| "special-rate-fya"
	| "zero-emission-car-fya"
	| "main-pool-wda"
	| "special-rate-pool-wda"
	| "small-pool-main"
	| "small-pool-special-rate"
	| "single-asset-wda"
	| "balancing-allowance";

export interface PoolResult {
	broughtForward: Pence;
	additions: Pence;
	disposals: Pence;
	allowance: Pence;
	balancingCharge: Pence;
	carriedForward: Pence;
}

export interface ShortLifeAssetPoolResult extends PoolResult {
	id: string;
	cutOff: IsoDate;
	/**
	 * `final`: a disposal event this period, the final chargeable period with
	 * a balancing allowance or charge (CAA 2001 s65(1), s55(2), (3));
	 * `open`: carried forward.
	 */
	status: "open" | "final";
}

export interface CapitalAllowancesResult {
	/** Annual investment allowance limit for the period (CAA 2001 s51A). */
	aiaLimit: Pence;
	aia: Pence;
	fullExpensing: Pence;
	specialRateFya: Pence;
	zeroEmissionCarFya: Pence;
	mainPool: PoolResult;
	specialRatePool: PoolResult;
	/**
	 * Short-life asset pools of this period: brought forward and created by
	 * this period's additions, except those that reached the cut-off
	 * (`shortLifeAssetTransfers`).
	 */
	singleAssetPools: readonly ShortLifeAssetPoolResult[];
	/**
	 * Short-life asset pools that reached their cut-off before the end of
	 * this period without a final chargeable period: their balance is
	 * allocated to the main pool this period, included in
	 * `mainPool.additions` (CAA 2001 s86(2), (5); CA23640).
	 */
	shortLifeAssetTransfers: readonly { id: string; cutOff: IsoDate; amount: Pence }[];
	/** Balancing charges on disposals of assets that had full expensing or the 50% FYA (CAA 2001 s59A, s59B). */
	firstYearAllowanceBalancingCharges: { fullExpensing: Pence; specialRateFya: Pence };
	/**
	 * The unrelieved half of expenditure that got the 50% allowance this
	 * period. It is pooled in a later period, not this one (CA23230,
	 * CA23174AB), so it is carried to the next period's
	 * `specialRateFyaBalanceBroughtForward`.
	 */
	specialRateFyaBalanceCarriedForward: Pence;
	/** The main pool writing down allowance rate applied, in basis points before any short-period reduction (1499 = 14.99%). */
	mainRateBasisPoints: number;
	/** Per-addition allocation. */
	allocations: readonly {
		id: string;
		aia: Pence;
		firstYearAllowance: Pence;
		firstYearAllowanceKind?:
			| "full-expensing"
			| "special-rate-fya"
			| "zero-emission-car-fya";
		toPool: "main" | "special-rate" | "single-asset" | "none";
		pooled: Pence;
	}[];
	totalAllowances: Pence;
	totalBalancingCharges: Pence;
}

export interface LossesResult {
	/** Trading loss of this period (box 780), zero if a profit. */
	arising: Pence;
	/** Pre-2017 losses set against trading profits (s45, box 160). */
	usedPre2017: Pence;
	/** Post-2017 losses set against total profits (s45A, box 285). */
	usedPost2017: Pence;
	/** Current period loss set against total profits (s37(3)(a), part of box 275). */
	usedCurrentYear: Pence;
	/** Later period loss carried back into this one (s37(3)(b), part of box 275). */
	usedFromLaterPeriod: Pence;
	/** Current period loss carried back to the previous 12 months (s37(3)(b)). */
	carriedBack: Pence;
	/** Deductions allowance for the period (CTA 2010 s269ZR). */
	deductionsAllowance: Pence;
	carriedForwardPre2017: Pence;
	carriedForwardPost2017: Pence;
}

export interface S455Repayment {
	participator: string;
	repaid: Pence;
	released: Pence;
	date: IsoDate;
}

/** CT600A, loans to participators by close companies. */
export interface S455Result {
	/** A5: a loan made in the period was released or written off before its end. */
	releasedBeforeEnd: boolean;
	/** Part 1: loans made in the period and outstanding at its end (A10, whole pounds). */
	loansOutstandingAtEnd: readonly { participator: string; amount: Pence }[];
	/** A15. */
	totalLoans: Pence;
	/** A20: tax chargeable on the loans, each at the rate for its date. */
	taxChargeable: Pence;
	/** Part 2: repaid, released or written off after the period end and within nine months (A25 to A45). */
	reliefEarlier: readonly S455Repayment[];
	reliefEarlierDue: Pence;
	/** Part 3: repaid more than nine months after the period end, relief due now (A50 to A70). */
	reliefLater: readonly S455Repayment[];
	reliefLaterDue: Pence;
	/** A80 and box 480. */
	taxPayable: Pence;
	/**
	 * Present when the return is filed at a lower rate than the law charges:
	 * loans made from 6 April 2026 are taxed at 35.75% (FA 2026 s4) but HMRC's
	 * service accepts only 33.75% until 6 April 2027, and HMRC asks for the
	 * return to be filed at 33.75% and amended after that date. These are the
	 * CT600A figures at the rate in law, for the amendment (and for paying
	 * the tax actually due).
	 */
	legalRate?: {
		taxChargeable: Pence;
		reliefEarlierDue: Pence;
		reliefLaterDue: Pence;
		taxPayable: Pence;
		/** The return is amended to these figures after this date. */
		amendAfter: IsoDate;
	};
}

export type InstalmentStatus =
	| "not-large"
	| "large-first-year-exempt"
	| "large"
	| "very-large";

export interface PaymentResult {
	/** Nine months and one day after the period end (TMA 1970 s59D). */
	normalDueDate: IsoDate;
	/** Twelve months after the end of the period of account (FA 1998 Sch 18 para 14). */
	filingDeadline: IsoDate;
	instalments: InstalmentStatus;
	/**
	 * Present when instalments are due: the engine does not compute the
	 * instalment schedule (SI 1998/3175) and says why.
	 */
	instalmentRefusal?: Refusal;
	/** s455 tax is due with the corporation tax, nine months and one day after the period (CTA 2010 s455(3)). */
	s455DueDate?: IsoDate;
}

/** The CT600 boxes the engine fills. Money boxes are pence; whole-pound boxes are multiples of 100. */
export interface Ct600Boxes {
	b30: IsoDate;
	b35: IsoDate;
	b145?: Pence;
	b155?: Pence;
	b160?: Pence;
	b165?: Pence;
	b170?: Pence;
	b190?: Pence;
	b235?: Pence;
	b275?: Pence;
	b280?: true;
	b285?: Pence;
	b295?: Pence;
	b300?: Pence;
	b305?: Pence;
	b315: Pence;
	b326?: number;
	b329?: true;
	/** Financial year rows: boxes 330 to 345, then 380 to 395. */
	financialYears: readonly {
		year: number;
		rows: readonly { profit: Pence; rateBasisPoints: number; tax: Pence }[];
	}[];
	b430?: Pence;
	b435?: Pence;
	b440: Pence;
	b475?: Pence;
	b480?: Pence;
	b485?: true;
	b510?: Pence;
	b525: Pence;
	b620?: Pence;
	b630?: true;
	b631?: true;
	b690?: Pence;
	/** Full expensing allowance and charge (688/689). */
	b688?: Pence;
	b689?: Pence;
	b693?: Pence;
	b694?: Pence;
	b695?: Pence;
	b700?: Pence;
	b705?: Pence;
	b710?: Pence;
	/** Other allowances and charges (725/730): single asset pools, and zero-emission car FYA for periods starting on or after 1 April 2026. */
	b725?: Pence;
	b726?: Pence;
	b727?: Pence;
	b730?: Pence;
	b760?: Pence;
	b770?: Pence;
	b773?: Pence;
	b775?: Pence;
	b780?: Pence;
	b845?: Pence;
}

export interface CtComputation {
	status: "computed";
	period: Period;
	/** Trading profit after capital allowances (negative for a loss). */
	tradingResult: Pence;
	adjustedProfitBeforeCapitalAllowances: Pence;
	totalProfits: Pence;
	taxableTotalProfits: Pence;
	augmentedProfits: Pence;
	financialYears: readonly FinancialYearPart[];
	corporationTax: Pence;
	marginalRelief: Pence;
	netCorporationTax: Pence;
	taxPayable: Pence;
	capitalAllowances: CapitalAllowancesResult;
	losses: LossesResult;
	loansToParticipators?: S455Result;
	payment: PaymentResult;
	boxes: Ct600Boxes;
	trace: readonly TraceEntry[];
}

export interface CtRefused {
	status: "refused";
	refusals: readonly Refusal[];
}

export type CtResult = CtComputation | CtRefused;
