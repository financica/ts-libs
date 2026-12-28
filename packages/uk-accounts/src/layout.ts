import type { UkFramework } from "./types.js";

/**
 * Where every figure goes: the lines of the balance sheet and profit and loss
 * account, in the order of the statutory formats, and the notes. A fact that
 * matches nothing here is refused.
 *
 * Formats: The Small Companies and Groups (Accounts and Directors' Report)
 * Regulations 2008 (SI 2008/409), Schedule 1, Part 1: Section B (balance
 * sheet format 1, profit and loss formats 1 and 2) and Section C (the
 * micro-entity formats, inserted by SI 2013/3008 and amended by SI 2015/980).
 * Concept choices follow the FRC taxonomy's balance sheet and income
 * statement presentation (roles 222 and 202) and what Companies House filings
 * tag in practice (see README "Evidence").
 */

export interface Tag {
	concept: string;
	dimensions?: Record<string, string>;
}

export interface Line {
	key: string;
	label: string;
	/** The first tag is the canonical one; the others are tagging variants seen in filings. */
	tags: Tag[];
	kind: "item" | "subtotal" | "total";
	/** Shown as a deduction: a positive amount prints in brackets. */
	deduct?: boolean;
	indent?: 0 | 1;
	/** The format letter or number of the item, for the reader. */
	ref?: string;
}

/** A line per member of one dimension of one concept, e.g. the classes of capital and reserves. */
export interface MemberLines {
	key: string;
	concept: string;
	dimension: string;
	/** Allowed members, in display order. */
	members: string[];
	/**
	 * Members that are the sum of other members of the list: the group total
	 * counts a subtotal member instead of its components, and a subtotal
	 * given with any of its components must equal their sum.
	 */
	subtotals?: Record<string, { members: string[]; source: string }>;
	indent?: 0 | 1;
}

export type Row = Line | MemberLines | { heading: string };

export interface StatementLayout {
	id: "balanceSheet" | "profitAndLoss";
	title: string;
	rows: Row[];
}

/** `total` must equal the sum of `plus` less the sum of `minus` (keys of lines or member lines). */
export interface SumRule {
	total: string;
	plus: string[];
	minus: string[];
	source: string;
}

export type NoteShape =
	/** Rows are figures (concept and dimensions), columns are the two periods. */
	| { kind: "comparative" }
	/** Rows are figures at a period, columns are the members of the note's axes. */
	| { kind: "movement"; rows: [string, "current" | "prior"][] };

export interface NoteFamily {
	id: string;
	title: string;
	frameworks: UkFramework[];
	/** Concepts and the label each row shows. */
	concepts: [string, string][];
	/** Dimensions a fact in this note may carry; the taxonomy decides which members. */
	axes: string[];
	shape: NoteShape;
}

export const isMemberLines = (row: Row): row is MemberLines => "dimension" in row;
export const isLine = (row: Row): row is Line => "tags" in row;

const WITHIN_ONE_YEAR: Tag[] = [
	{
		concept: "Creditors",
		dimensions: { MaturitiesOrExpirationPeriodsDimension: "WithinOneYear" },
	},
	{
		concept: "Creditors",
		dimensions: {
			"FinancialInstrumentCurrentNon-currentDimension":
				"CurrentFinancialInstruments",
		},
	},
	{
		concept: "Creditors",
		dimensions: {
			"FinancialInstrumentCurrentNon-currentDimension":
				"CurrentFinancialInstruments",
			MaturitiesOrExpirationPeriodsDimension: "WithinOneYear",
		},
	},
];

const AFTER_ONE_YEAR: Tag[] = [
	{
		concept: "Creditors",
		dimensions: { MaturitiesOrExpirationPeriodsDimension: "AfterOneYear" },
	},
	{
		concept: "Creditors",
		dimensions: {
			"FinancialInstrumentCurrentNon-currentDimension":
				"Non-currentFinancialInstruments",
		},
	},
	{
		concept: "Creditors",
		dimensions: {
			"FinancialInstrumentCurrentNon-currentDimension":
				"Non-currentFinancialInstruments",
			MaturitiesOrExpirationPeriodsDimension: "AfterOneYear",
		},
	},
];

/**
 * Capital and reserves, SI 2008/409 Sch 1 format 1 item K: I called up share
 * capital, II share premium, III revaluation reserve, IV other reserves (1
 * capital redemption reserve, 2 reserve for own shares, 3 reserves provided
 * for by the articles, 4 other reserves), V profit and loss account. Two
 * members are sums of others, so the total counts each once:
 * `OtherReservesSubtotal` is item IV, every reserve that is not I, II, III
 * or V; `CapitalReserve` is the parent of `CapitalRedemptionReserve` and
 * `OtherCapitalReserve` in the FRC `EquityClassesDimension` domain.
 */
const OTHER_RESERVES = [
	"CapitalRedemptionReserve",
	"OtherCapitalReserve",
	"CapitalReserve",
	"MergerReserve",
	"OtherMiscellaneousReserve",
];
const EQUITY_CLASSES: MemberLines = {
	key: "equityClasses",
	concept: "Equity",
	dimension: "EquityClassesDimension",
	members: [
		"ShareCapital",
		"SharePremium",
		"RevaluationReserve",
		...OTHER_RESERVES,
		"OtherReservesSubtotal",
		"RetainedEarningsAccumulatedLosses",
	],
	subtotals: {
		CapitalReserve: {
			members: ["CapitalRedemptionReserve", "OtherCapitalReserve"],
			source: "FRC taxonomy, EquityClassesDimension domain (CapitalReserve)",
		},
		OtherReservesSubtotal: {
			members: OTHER_RESERVES,
			source: "SI 2008/409 Sch 1 balance sheet format 1, item K IV",
		},
	},
	indent: 1,
};

/** Items E to K, common to the micro-entity and the format 1 balance sheet. */
function liabilitiesAndEquity(framework: UkFramework): Row[] {
	const accruals: Tag[] = [
		{ concept: "AccruedLiabilitiesNotExpressedWithinCreditorsSubtotal" },
		// Accruals and deferred income shown as item J, without a maturity.
		{ concept: "AccruedLiabilitiesDeferredIncome" },
	];
	return [
		{
			key: "creditorsWithinOneYear",
			label: "Creditors: amounts falling due within one year",
			tags: WITHIN_ONE_YEAR,
			kind: "item",
			deduct: true,
			ref: "E",
		},
		{
			key: "netCurrentAssets",
			label: "Net current assets (liabilities)",
			tags: [{ concept: "NetCurrentAssetsLiabilities" }],
			kind: "subtotal",
			ref: "F",
		},
		{
			key: "totalAssetsLessCurrentLiabilities",
			label: "Total assets less current liabilities",
			tags: [{ concept: "TotalAssetsLessCurrentLiabilities" }],
			kind: "subtotal",
			ref: "G",
		},
		{
			key: "creditorsAfterOneYear",
			label: "Creditors: amounts falling due after more than one year",
			tags: AFTER_ONE_YEAR,
			kind: "item",
			deduct: true,
			ref: "H",
		},
		// The small company layout analyses provisions in a note; the micro
		// formats have no notes for them, so the greater detail of item I
		// (taxation, other provisions) goes on the face (Sch 1 para 3(1)).
		...(framework === "FRS105"
			? [
					{
						key: "provisionsTaxation",
						label: "Taxation, including deferred taxation",
						tags: [
							{
								concept:
									"TaxationIncludingDeferredTaxationBalanceSheetSubtotal",
							},
						],
						kind: "item",
						deduct: true,
						indent: 1,
						ref: "I 2",
					} satisfies Line,
					{
						key: "otherProvisions",
						label: "Other provisions",
						tags: [{ concept: "OtherProvisionsBalanceSheetSubtotal" }],
						kind: "item",
						deduct: true,
						indent: 1,
						ref: "I 3",
					} satisfies Line,
				]
			: []),
		{
			key: "provisions",
			label: "Provisions for liabilities",
			tags: [{ concept: "ProvisionsForLiabilitiesBalanceSheetSubtotal" }],
			kind: "item",
			deduct: true,
			ref: "I",
		},
		{
			key: "accruals",
			label: "Accruals and deferred income",
			tags: accruals,
			kind: "item",
			deduct: true,
			ref: "J",
		},
		{
			key: "netAssets",
			label: "Net assets (liabilities)",
			tags: [{ concept: "NetAssetsLiabilities" }],
			kind: "total",
		},
		{ heading: "Capital and reserves" },
		EQUITY_CLASSES,
		{
			key: "equity",
			label: "Total capital and reserves",
			tags: [{ concept: "Equity" }],
			kind: "total",
			ref: "K",
		},
	];
}

/**
 * Fixed and current asset items of balance sheet format 1 (items B I to III
 * and C I to IV). The micro-entity format has only the totals B and C, but
 * "any item required to be shown ... may be shown in greater detail than
 * required by the particular format used" (SI 2008/409 Sch 1 para 3(1)),
 * which micro-entity filings use to show, say, tangible assets on the face.
 */
const ASSET_DETAIL = {
	intangibleAssets: {
		key: "intangibleAssets",
		label: "Intangible assets",
		tags: [{ concept: "IntangibleAssets" }],
		kind: "item",
		indent: 1,
		ref: "B I",
	},
	tangibleAssets: {
		key: "tangibleAssets",
		label: "Tangible assets",
		tags: [{ concept: "PropertyPlantEquipment" }],
		kind: "item",
		indent: 1,
		ref: "B II",
	},
	investmentProperty: {
		key: "investmentProperty",
		label: "Investment property",
		tags: [{ concept: "InvestmentProperty" }],
		kind: "item",
		indent: 1,
		ref: "B II",
	},
	fixedAssetInvestments: {
		key: "fixedAssetInvestments",
		label: "Investments",
		tags: [{ concept: "InvestmentsFixedAssets" }],
		kind: "item",
		indent: 1,
		ref: "B III",
	},
	stocks: {
		key: "stocks",
		label: "Stocks",
		tags: [{ concept: "TotalInventories" }],
		kind: "item",
		indent: 1,
		ref: "C I",
	},
	debtors: {
		key: "debtors",
		label: "Debtors",
		tags: [{ concept: "Debtors" }],
		kind: "item",
		indent: 1,
		ref: "C II",
	},
	currentAssetInvestments: {
		key: "currentAssetInvestments",
		label: "Investments",
		tags: [{ concept: "CurrentAssetInvestments" }],
		kind: "item",
		indent: 1,
		ref: "C III",
	},
	cash: {
		key: "cash",
		label: "Cash at bank and in hand",
		tags: [{ concept: "CashBankOnHand" }],
		kind: "item",
		indent: 1,
		ref: "C IV",
	},
} satisfies Record<string, Line>;

const MICRO_BALANCE_SHEET: StatementLayout = {
	id: "balanceSheet",
	title: "Balance sheet",
	rows: [
		{
			key: "calledUpShareCapitalNotPaid",
			label: "Called up share capital not paid",
			tags: [
				{ concept: "CalledUpShareCapitalNotPaidNotExpressedAsCurrentAsset" },
			],
			kind: "item",
			ref: "A",
		},
		ASSET_DETAIL.intangibleAssets,
		ASSET_DETAIL.tangibleAssets,
		ASSET_DETAIL.investmentProperty,
		ASSET_DETAIL.fixedAssetInvestments,
		{
			key: "fixedAssets",
			label: "Fixed assets",
			tags: [{ concept: "FixedAssets" }],
			kind: "item",
			ref: "B",
		},
		ASSET_DETAIL.stocks,
		ASSET_DETAIL.debtors,
		ASSET_DETAIL.currentAssetInvestments,
		ASSET_DETAIL.cash,
		{
			key: "currentAssets",
			label: "Current assets",
			tags: [{ concept: "CurrentAssets" }],
			kind: "item",
			ref: "C",
		},
		{
			key: "prepayments",
			label: "Prepayments and accrued income",
			tags: [
				{
					concept:
						"PrepaymentsAccruedIncomeNotExpressedWithinCurrentAssetSubtotal",
				},
				// The micro balance sheet has no debtors analysis, so an
				// undimensioned PrepaymentsAccruedIncome can only be item D.
				{ concept: "PrepaymentsAccruedIncome" },
			],
			kind: "item",
			ref: "D",
		},
		...liabilitiesAndEquity("FRS105"),
	],
};

const SMALL_BALANCE_SHEET: StatementLayout = {
	id: "balanceSheet",
	title: "Balance sheet",
	rows: [
		{
			key: "calledUpShareCapitalNotPaid",
			label: "Called up share capital not paid",
			tags: [
				{ concept: "CalledUpShareCapitalNotPaidNotExpressedAsCurrentAsset" },
			],
			kind: "item",
			ref: "A",
		},
		{ heading: "Fixed assets" },
		ASSET_DETAIL.intangibleAssets,
		ASSET_DETAIL.tangibleAssets,
		ASSET_DETAIL.investmentProperty,
		ASSET_DETAIL.fixedAssetInvestments,
		{
			key: "fixedAssets",
			label: "Total fixed assets",
			tags: [{ concept: "FixedAssets" }],
			kind: "subtotal",
			ref: "B",
		},
		{ heading: "Current assets" },
		ASSET_DETAIL.stocks,
		ASSET_DETAIL.debtors,
		ASSET_DETAIL.currentAssetInvestments,
		ASSET_DETAIL.cash,
		{
			key: "currentAssets",
			label: "Total current assets",
			tags: [{ concept: "CurrentAssets" }],
			kind: "subtotal",
			ref: "C",
		},
		{
			key: "prepayments",
			label: "Prepayments and accrued income",
			tags: [
				{
					concept:
						"PrepaymentsAccruedIncomeNotExpressedWithinCurrentAssetSubtotal",
				},
			],
			kind: "item",
			ref: "D",
		},
		...liabilitiesAndEquity("FRS102-1A"),
	],
};

/**
 * Notes on the balance sheet formats, SI 2008/409 Sch 1 (and the
 * corresponding notes to the micro-entity formats): net current assets take
 * prepayments and accrued income into account wherever shown (note 11), and
 * the format's own arithmetic gives the other subtotals.
 */
const BALANCE_SHEET_RULES: SumRule[] = [
	{
		total: "fixedAssets",
		plus: [
			"intangibleAssets",
			"tangibleAssets",
			"investmentProperty",
			"fixedAssetInvestments",
		],
		minus: [],
		source: "SI 2008/409 Sch 1 balance sheet format 1, item B",
	},
	{
		total: "currentAssets",
		plus: ["stocks", "debtors", "currentAssetInvestments", "cash"],
		minus: [],
		source: "SI 2008/409 Sch 1 balance sheet format 1, item C",
	},
	{
		total: "netCurrentAssets",
		plus: ["currentAssets", "prepayments"],
		minus: ["creditorsWithinOneYear"],
		source: "SI 2008/409 Sch 1 balance sheet format 1, item F and note (11)",
	},
	{
		total: "totalAssetsLessCurrentLiabilities",
		plus: ["calledUpShareCapitalNotPaid", "fixedAssets", "netCurrentAssets"],
		minus: [],
		source: "SI 2008/409 Sch 1 balance sheet format 1, item G",
	},
	{
		total: "provisions",
		plus: ["provisionsTaxation", "otherProvisions"],
		minus: [],
		source: "SI 2008/409 Sch 1 balance sheet format 1, item I",
	},
	{
		total: "netAssets",
		plus: ["totalAssetsLessCurrentLiabilities"],
		minus: ["creditorsAfterOneYear", "provisions", "accruals"],
		source: "SI 2008/409 Sch 1 balance sheet format 1, items H to J",
	},
	{
		total: "equity",
		plus: ["netAssets"],
		minus: [],
		source: "SI 2008/409 Sch 1 balance sheet format 1: capital and reserves (K) equal net assets",
	},
	{
		total: "equity",
		plus: ["equityClasses"],
		minus: [],
		source: "SI 2008/409 Sch 1 balance sheet format 1, item K I to V",
	},
];

const TAX: Line = {
	key: "tax",
	label: "Tax on profit",
	tags: [{ concept: "TaxTaxCreditOnProfitOrLossOnOrdinaryActivities" }],
	kind: "item",
	deduct: true,
};

const PROFIT_BEFORE_TAX: Line = {
	key: "profitBeforeTax",
	label: "Profit (loss) before tax",
	tags: [{ concept: "ProfitLossOnOrdinaryActivitiesBeforeTax" }],
	kind: "subtotal",
};

const PROFIT: Line = {
	key: "profit",
	label: "Profit (loss) for the financial year",
	tags: [{ concept: "ProfitLoss" }],
	kind: "total",
};

/** SI 2008/409 Sch 1 Section C, micro-entity profit and loss format, items A to H. */
const MICRO_PROFIT_AND_LOSS: StatementLayout = {
	id: "profitAndLoss",
	title: "Profit and loss account",
	rows: [
		{
			key: "turnover",
			label: "Turnover",
			tags: [{ concept: "TurnoverRevenue" }],
			kind: "item",
			ref: "A",
		},
		{
			key: "otherIncome",
			label: "Other income",
			tags: [{ concept: "OtherOperatingIncomeFormat2" }],
			kind: "item",
			ref: "B",
		},
		{
			key: "rawMaterials",
			label: "Cost of raw materials and consumables",
			tags: [{ concept: "RawMaterialsConsumablesUsed" }],
			kind: "item",
			deduct: true,
			ref: "C",
		},
		{
			key: "staffCosts",
			label: "Staff costs",
			tags: [{ concept: "StaffCostsEmployeeBenefitsExpense" }],
			kind: "item",
			deduct: true,
			ref: "D",
		},
		{
			key: "depreciation",
			label: "Depreciation and other amounts written off assets",
			tags: [{ concept: "DepreciationAmortisationImpairmentExpense" }],
			kind: "item",
			deduct: true,
			ref: "E",
		},
		{
			key: "otherCharges",
			label: "Other charges",
			tags: [{ concept: "OtherOperatingExpensesFormat2" }],
			kind: "item",
			deduct: true,
			ref: "F",
		},
		PROFIT_BEFORE_TAX,
		{ ...TAX, label: "Tax", ref: "G" },
		{ ...PROFIT, ref: "H" },
	],
};

const MICRO_PROFIT_AND_LOSS_RULES: SumRule[] = [
	{
		total: "profitBeforeTax",
		plus: ["turnover", "otherIncome"],
		minus: ["rawMaterials", "staffCosts", "depreciation", "otherCharges"],
		source: "SI 2008/409 Sch 1 Section C, micro-entity profit and loss format, items A to F",
	},
	{
		total: "profit",
		plus: ["profitBeforeTax"],
		minus: ["tax"],
		source: "SI 2008/409 Sch 1 Section C, micro-entity profit and loss format, items G and H",
	},
];

/** Items after operating profit, common to formats 1 and 2. */
const FINANCE_ROWS: Line[] = [
	{
		key: "incomeFromGroupShares",
		label: "Income from shares in group undertakings",
		tags: [{ concept: "IncomeFromSharesInGroupUndertakings" }],
		kind: "item",
	},
	{
		key: "incomeFromParticipatingInterests",
		label: "Income from participating interests",
		tags: [{ concept: "IncomeFromAssociatesJointVenturesParticipatingInterests" }],
		kind: "item",
	},
	{
		key: "incomeFromOtherInvestments",
		label: "Income from other fixed asset investments",
		tags: [{ concept: "IncomeFromOtherFixedAssetInvestments" }],
		kind: "item",
	},
	{
		key: "interestReceivable",
		label: "Other interest receivable and similar income",
		tags: [{ concept: "OtherInterestReceivableSimilarIncomeFinanceIncome" }],
		kind: "item",
	},
	{
		key: "gainOnDisposal",
		label: "Gain (loss) on disposal of assets",
		tags: [{ concept: "GainLossOnDisposalAssetsIncomeStatementSubtotal" }],
		kind: "item",
	},
	{
		key: "investmentWriteDowns",
		label: "Amounts written off investments",
		tags: [{ concept: "ImpairmentLossReversalOnInvestments" }],
		kind: "item",
		deduct: true,
	},
	{
		key: "interestPayable",
		label: "Interest payable and similar expenses",
		tags: [{ concept: "InterestPayableSimilarChargesFinanceCosts" }],
		kind: "item",
		deduct: true,
	},
];

const AFTER_TAX_ROWS: Line[] = [
	{
		key: "profitAfterTax",
		label: "Profit (loss) after tax",
		tags: [{ concept: "ProfitLossOnOrdinaryActivitiesAfterTax" }],
		kind: "subtotal",
	},
	{
		key: "otherTaxes",
		label: "Other taxes not shown under the items above",
		tags: [{ concept: "OtherTaxesNotAlreadyShown" }],
		kind: "item",
		deduct: true,
	},
];

const OPERATING_PROFIT: Line = {
	key: "operatingProfit",
	label: "Operating profit (loss)",
	tags: [{ concept: "OperatingProfitLoss" }],
	kind: "subtotal",
};

/** SI 2008/409 Sch 1 Section B, profit and loss account format 1. */
const FORMAT_1_PROFIT_AND_LOSS: StatementLayout = {
	id: "profitAndLoss",
	title: "Profit and loss account",
	rows: [
		{
			key: "turnover",
			label: "Turnover",
			tags: [{ concept: "TurnoverRevenue" }],
			kind: "item",
			ref: "1",
		},
		{
			key: "costOfSales",
			label: "Cost of sales",
			tags: [{ concept: "CostSales" }],
			kind: "item",
			deduct: true,
			ref: "2",
		},
		{
			key: "grossProfit",
			label: "Gross profit (loss)",
			tags: [{ concept: "GrossProfitLoss" }],
			kind: "subtotal",
			ref: "3",
		},
		{
			key: "distributionCosts",
			label: "Distribution costs",
			tags: [{ concept: "DistributionCosts" }],
			kind: "item",
			deduct: true,
			ref: "4",
		},
		{
			key: "administrativeExpenses",
			label: "Administrative expenses",
			tags: [{ concept: "AdministrativeExpenses" }],
			kind: "item",
			deduct: true,
			ref: "5",
		},
		{
			key: "otherOperatingIncome",
			label: "Other operating income",
			tags: [{ concept: "OtherOperatingIncomeFormat1" }],
			kind: "item",
			ref: "6",
		},
		{
			key: "otherOperatingExpenses",
			label: "Other operating expenses",
			tags: [{ concept: "OtherOperatingExpensesFormat1" }],
			kind: "item",
			deduct: true,
		},
		OPERATING_PROFIT,
		...FINANCE_ROWS,
		PROFIT_BEFORE_TAX,
		TAX,
		...AFTER_TAX_ROWS,
		PROFIT,
	],
};

/** SI 2008/409 Sch 1 Section B, profit and loss account format 2. */
const FORMAT_2_PROFIT_AND_LOSS: StatementLayout = {
	id: "profitAndLoss",
	title: "Profit and loss account",
	rows: [
		{
			key: "turnover",
			label: "Turnover",
			tags: [{ concept: "TurnoverRevenue" }],
			kind: "item",
			ref: "1",
		},
		{
			key: "changeInStocks",
			label: "Change in stocks of finished goods and in work in progress",
			tags: [
				{
					concept:
						"IncreaseDecreaseInStocksInventoriesFinishedGoodsWorkInProgress",
				},
			],
			kind: "item",
			ref: "2",
		},
		{
			key: "ownWorkCapitalised",
			label: "Own work capitalised",
			tags: [{ concept: "OwnWorkCapitalised" }],
			kind: "item",
			ref: "3",
		},
		{
			key: "otherOperatingIncome",
			label: "Other operating income",
			tags: [{ concept: "OtherOperatingIncomeFormat2" }],
			kind: "item",
			ref: "4",
		},
		{
			key: "rawMaterials",
			label: "Raw materials and consumables",
			tags: [{ concept: "RawMaterialsConsumablesUsed" }],
			kind: "item",
			deduct: true,
			ref: "5(a)",
		},
		{
			key: "otherExternalCharges",
			label: "Other external charges",
			tags: [{ concept: "OtherExternalCharges" }],
			kind: "item",
			deduct: true,
			ref: "5(b)",
		},
		{
			key: "staffCosts",
			label: "Staff costs",
			tags: [{ concept: "StaffCostsEmployeeBenefitsExpense" }],
			kind: "item",
			deduct: true,
			ref: "6",
		},
		{
			key: "depreciation",
			label: "Depreciation and other amounts written off tangible and intangible fixed assets",
			tags: [{ concept: "DepreciationAmortisationImpairmentExpense" }],
			kind: "item",
			deduct: true,
			ref: "7(a)",
		},
		{
			key: "exceptionalWriteOffs",
			label: "Amounts written off current assets, to the extent that they exceed write-offs which are normal",
			tags: [{ concept: "ExceptionalAmountsWrittenOffCurrentAssets" }],
			kind: "item",
			deduct: true,
			ref: "7(b)",
		},
		{
			key: "otherOperatingExpenses",
			label: "Other operating expenses",
			tags: [{ concept: "OtherOperatingExpensesFormat2" }],
			kind: "item",
			deduct: true,
			ref: "8",
		},
		OPERATING_PROFIT,
		...FINANCE_ROWS,
		PROFIT_BEFORE_TAX,
		TAX,
		...AFTER_TAX_ROWS,
		PROFIT,
	],
};

const FINANCE_RULES = (operating: string): SumRule[] => [
	{
		total: "profitBeforeTax",
		plus: [
			operating,
			"incomeFromGroupShares",
			"incomeFromParticipatingInterests",
			"incomeFromOtherInvestments",
			"interestReceivable",
			"gainOnDisposal",
		],
		minus: ["investmentWriteDowns", "interestPayable"],
		source: "SI 2008/409 Sch 1 profit and loss formats 1 (items 7 to 12) and 2 (items 9 to 14)",
	},
	{
		total: "profitAfterTax",
		plus: ["profitBeforeTax"],
		minus: ["tax"],
		source: "SI 2008/409 Sch 1 profit and loss formats 1 (item 13) and 2 (item 15)",
	},
	{
		total: "profit",
		plus: ["profitAfterTax"],
		minus: ["otherTaxes"],
		source: "SI 2008/409 Sch 1 profit and loss formats 1 (items 14 and 15) and 2 (items 16 and 17)",
	},
];

const FORMAT_1_RULES: SumRule[] = [
	{
		total: "grossProfit",
		plus: ["turnover"],
		minus: ["costOfSales"],
		source: "SI 2008/409 Sch 1 profit and loss format 1, items 1 to 3",
	},
	{
		total: "operatingProfit",
		plus: ["grossProfit", "otherOperatingIncome"],
		minus: [
			"distributionCosts",
			"administrativeExpenses",
			"otherOperatingExpenses",
		],
		source: "SI 2008/409 Sch 1 profit and loss format 1, items 3 to 6",
	},
	...FINANCE_RULES("operatingProfit"),
];

const FORMAT_2_RULES: SumRule[] = [
	{
		total: "operatingProfit",
		plus: [
			"turnover",
			"changeInStocks",
			"ownWorkCapitalised",
			"otherOperatingIncome",
		],
		minus: [
			"rawMaterials",
			"otherExternalCharges",
			"staffCosts",
			"depreciation",
			"exceptionalWriteOffs",
			"otherOperatingExpenses",
		],
		source: "SI 2008/409 Sch 1 profit and loss format 2, items 1 to 8",
	},
	...FINANCE_RULES("operatingProfit"),
];

/** Concepts only one of the two small-company P&L formats uses: they decide the format. */
export const FORMAT_1_ONLY = [
	"CostSales",
	"GrossProfitLoss",
	"DistributionCosts",
	"AdministrativeExpenses",
	"OtherOperatingIncomeFormat1",
	"OtherOperatingExpensesFormat1",
];
export const FORMAT_2_ONLY = [
	"IncreaseDecreaseInStocksInventoriesFinishedGoodsWorkInProgress",
	"OwnWorkCapitalised",
	"OtherOperatingIncomeFormat2",
	"RawMaterialsConsumablesUsed",
	"OtherExternalCharges",
	"StaffCostsEmployeeBenefitsExpense",
	"DepreciationAmortisationImpairmentExpense",
	"ExceptionalAmountsWrittenOffCurrentAssets",
	"OtherOperatingExpensesFormat2",
];

export type ProfitAndLossFormat = "micro" | "format1" | "format2";

export function balanceSheetLayout(framework: UkFramework): {
	layout: StatementLayout;
	rules: SumRule[];
} {
	return {
		layout: framework === "FRS105" ? MICRO_BALANCE_SHEET : SMALL_BALANCE_SHEET,
		rules: BALANCE_SHEET_RULES,
	};
}

export function profitAndLossLayout(format: ProfitAndLossFormat): {
	layout: StatementLayout;
	rules: SumRule[];
} {
	switch (format) {
		case "micro":
			return {
				layout: MICRO_PROFIT_AND_LOSS,
				rules: MICRO_PROFIT_AND_LOSS_RULES,
			};
		case "format1":
			return { layout: FORMAT_1_PROFIT_AND_LOSS, rules: FORMAT_1_RULES };
		case "format2":
			return { layout: FORMAT_2_PROFIT_AND_LOSS, rules: FORMAT_2_RULES };
	}
}

const BOTH: UkFramework[] = ["FRS105", "FRS102-1A"];
const SMALL: UkFramework[] = ["FRS102-1A"];
const BALANCE_AXES = [
	"FinancialInstrumentCurrentNon-currentDimension",
	"MaturitiesOrExpirationPeriodsDimension",
];

/**
 * The notes with figures, in the order they print. The micro-entity notes
 * are limited to those SI 2008/409 Sch 1 Part 3 requires of a micro-entity:
 * financial commitments, guarantees and contingencies (para 57) and advances
 * and credits to directors (s413). FRS 102 Section 1A small company notes
 * add the fixed asset movements (para 48), the analyses of the balance sheet
 * items, and the other notes small companies commonly give.
 */
export const NOTE_FAMILIES: NoteFamily[] = [
	{
		id: "intangibleAssets",
		title: "Intangible fixed assets",
		frameworks: SMALL,
		concepts: [
			["IntangibleAssetsGrossCost", "Cost or valuation"],
			[
				"AdditionsOtherThanThroughBusinessCombinationsIntangibleAssets",
				"Additions",
			],
			[
				"TotalAdditionsIncludingFromBusinessCombinationsIntangibleAssets",
				"Additions",
			],
			["DisposalsIntangibleAssets", "Disposals"],
			[
				"AccumulatedAmortisationImpairmentIntangibleAssets",
				"Amortisation and impairment",
			],
			[
				"IncreaseFromAmortisationChargeForYearIntangibleAssets",
				"Charge for the period",
			],
			[
				"DisposalsDecreaseInAmortisationImpairmentIntangibleAssets",
				"Eliminated on disposal",
			],
			["IntangibleAssets", "Net book value"],
		],
		axes: ["IntangibleAssetClassesDimension"],
		shape: {
			kind: "movement",
			rows: [
				["IntangibleAssetsGrossCost", "prior"],
				[
					"AdditionsOtherThanThroughBusinessCombinationsIntangibleAssets",
					"current",
				],
				[
					"TotalAdditionsIncludingFromBusinessCombinationsIntangibleAssets",
					"current",
				],
				["DisposalsIntangibleAssets", "current"],
				["IntangibleAssetsGrossCost", "current"],
				["AccumulatedAmortisationImpairmentIntangibleAssets", "prior"],
				["IncreaseFromAmortisationChargeForYearIntangibleAssets", "current"],
				[
					"DisposalsDecreaseInAmortisationImpairmentIntangibleAssets",
					"current",
				],
				["AccumulatedAmortisationImpairmentIntangibleAssets", "current"],
				["IntangibleAssets", "current"],
				["IntangibleAssets", "prior"],
			],
		},
	},
	{
		id: "tangibleAssets",
		title: "Tangible fixed assets",
		frameworks: SMALL,
		concepts: [
			["PropertyPlantEquipmentGrossCost", "Cost or valuation"],
			[
				"AdditionsOtherThanThroughBusinessCombinationsPropertyPlantEquipment",
				"Additions",
			],
			[
				"TotalAdditionsIncludingFromBusinessCombinationsPropertyPlantEquipment",
				"Additions",
			],
			["DisposalsPropertyPlantEquipment", "Disposals"],
			[
				"IncreaseDecreaseDueToTransfersBetweenClassesPropertyPlantEquipment",
				"Transfers",
			],
			[
				"AccumulatedDepreciationImpairmentPropertyPlantEquipment",
				"Depreciation and impairment",
			],
			[
				"IncreaseFromDepreciationChargeForYearPropertyPlantEquipment",
				"Charge for the period",
			],
			[
				"DisposalsDecreaseInDepreciationImpairmentPropertyPlantEquipment",
				"Eliminated on disposal",
			],
			[
				"IncreaseDecreaseInDepreciationImpairmentPropertyPlantEquipment",
				"Movement in depreciation and impairment",
			],
			["PropertyPlantEquipment", "Net book value"],
		],
		axes: ["PropertyPlantEquipmentClassesDimension", "PPEOwnershipDimension"],
		shape: {
			kind: "movement",
			rows: [
				["PropertyPlantEquipmentGrossCost", "prior"],
				[
					"AdditionsOtherThanThroughBusinessCombinationsPropertyPlantEquipment",
					"current",
				],
				[
					"TotalAdditionsIncludingFromBusinessCombinationsPropertyPlantEquipment",
					"current",
				],
				["DisposalsPropertyPlantEquipment", "current"],
				[
					"IncreaseDecreaseDueToTransfersBetweenClassesPropertyPlantEquipment",
					"current",
				],
				["PropertyPlantEquipmentGrossCost", "current"],
				["AccumulatedDepreciationImpairmentPropertyPlantEquipment", "prior"],
				[
					"IncreaseFromDepreciationChargeForYearPropertyPlantEquipment",
					"current",
				],
				[
					"DisposalsDecreaseInDepreciationImpairmentPropertyPlantEquipment",
					"current",
				],
				[
					"IncreaseDecreaseInDepreciationImpairmentPropertyPlantEquipment",
					"current",
				],
				["AccumulatedDepreciationImpairmentPropertyPlantEquipment", "current"],
				["PropertyPlantEquipment", "current"],
				["PropertyPlantEquipment", "prior"],
			],
		},
	},
	{
		id: "fixedAssetInvestments",
		title: "Fixed asset investments",
		frameworks: SMALL,
		concepts: [
			["InvestmentsFixedAssets", "Investments"],
			["InvestmentsInGroupUndertakings", "Investments in group undertakings"],
			[
				"InvestmentsInGroupUndertakingsParticipatingInterests",
				"Investments in group undertakings and participating interests",
			],
			["LoansToGroupUndertakings", "Loans to group undertakings"],
			[
				"InvestmentsInAssociatesJointVenturesParticipatingInterests",
				"Participating interests",
			],
			[
				"LoansToAssociatesJointVenturesParticipatingInterests",
				"Loans to undertakings in which the company has a participating interest",
			],
			["OtherInvestmentsOtherThanLoans", "Other investments other than loans"],
			["OtherLoansClassifiedUnderInvestments", "Other loans"],
		],
		axes: ["InvestmentsMovementsDimension"],
		shape: { kind: "comparative" },
	},
	{
		id: "stocks",
		title: "Stocks",
		frameworks: SMALL,
		concepts: [
			["RawMaterialsConsumables", "Raw materials and consumables"],
			["WorkInProgress", "Work in progress"],
			["FinishedGoodsGoodsForResale", "Finished goods and goods for resale"],
			["FinishedGoods", "Finished goods"],
			["OtherInventories", "Other stocks"],
		],
		axes: [],
		shape: { kind: "comparative" },
	},
	{
		id: "debtors",
		title: "Debtors",
		frameworks: SMALL,
		concepts: [
			["TradeDebtorsTradeReceivables", "Trade debtors"],
			["AmountsOwedByGroupUndertakings", "Amounts owed by group undertakings"],
			[
				"AmountsOwedByGroupUndertakingsParticipatingInterests",
				"Amounts owed by group undertakings and participating interests",
			],
			[
				"AmountsOwedByAssociatesJointVenturesParticipatingInterests",
				"Amounts owed by undertakings in which the company has a participating interest",
			],
			["AmountsOwedByDirectors", "Amounts owed by directors"],
			[
				"CalledUpShareCapitalNotPaidCurrentAsset",
				"Called up share capital not paid",
			],
			["CorporationTaxRecoverable", "Corporation tax recoverable"],
			["RecoverableValue-addedTax", "VAT recoverable"],
			["DeferredTaxAssetDebtors", "Deferred tax asset"],
			["OtherDebtors", "Other debtors"],
			["Prepayments", "Prepayments"],
			["AccruedIncome", "Accrued income"],
			["PrepaymentsAccruedIncome", "Prepayments and accrued income"],
			["Debtors", "Total debtors"],
		],
		axes: BALANCE_AXES,
		shape: { kind: "comparative" },
	},
	{
		id: "creditors",
		title: "Creditors",
		frameworks: SMALL,
		concepts: [
			["DebenturesInIssue", "Debenture loans"],
			["BankBorrowingsOverdrafts", "Bank loans and overdrafts"],
			["BankBorrowings", "Bank loans"],
			["BankOverdrafts", "Bank overdrafts"],
			[
				"FinanceLeaseLiabilitiesPresentValueTotal",
				"Obligations under finance leases and hire purchase contracts",
			],
			["TotalBorrowings", "Total borrowings"],
			["PaymentsReceivedOnAccount", "Payments received on account"],
			["TradeCreditorsTradePayables", "Trade creditors"],
			["BillsExchangePayable", "Bills of exchange payable"],
			["AmountsOwedToGroupUndertakings", "Amounts owed to group undertakings"],
			[
				"AmountsOwedToGroupUndertakingsParticipatingInterests",
				"Amounts owed to group undertakings and participating interests",
			],
			[
				"AmountsOwedToAssociatesJointVenturesParticipatingInterests",
				"Amounts owed to undertakings in which the company has a participating interest",
			],
			["AmountsOwedToDirectors", "Amounts owed to directors"],
			["LoansFromDirectors", "Loans from directors"],
			["CorporationTaxPayable", "Corporation tax"],
			["Value-addedTaxPayable", "VAT"],
			["OtherTaxationPayable", "Other taxation"],
			["TaxationSocialSecurityPayable", "Taxation and social security"],
			[
				"OtherTaxationSocialSecurityPayable",
				"Other taxation and social security",
			],
			["OtherCreditors", "Other creditors"],
			[
				"OtherCreditorsIncludingTaxationSocialSecurityBalanceSheetSubtotal",
				"Other creditors including taxation and social security",
			],
			["AccruedLiabilities", "Accruals"],
			["DeferredIncome", "Deferred income"],
			["AccruedLiabilitiesDeferredIncome", "Accruals and deferred income"],
			["Creditors", "Total creditors"],
		],
		axes: [...BALANCE_AXES, "SecuredStatusDimension"],
		shape: { kind: "comparative" },
	},
	{
		id: "provisions",
		title: "Provisions for liabilities",
		frameworks: SMALL,
		concepts: [
			[
				"TaxationIncludingDeferredTaxationBalanceSheetSubtotal",
				"Taxation, including deferred taxation",
			],
			["DeferredTaxLiabilities", "Deferred tax liabilities"],
			["RetirementBenefitObligationsSurplus", "Pensions and similar obligations"],
			["OtherProvisionsBalanceSheetSubtotal", "Other provisions"],
			["Provisions", "Provisions"],
		],
		axes: ["ProvisionsClassesDimension"],
		shape: { kind: "comparative" },
	},
	{
		id: "reserves",
		title: "Reserves",
		frameworks: SMALL,
		concepts: [
			["ProfitLoss", "Profit (loss) for the period"],
			["DividendsPaid", "Dividends paid"],
			["ComprehensiveIncomeExpense", "Total comprehensive income"],
		],
		axes: ["EquityClassesDimension"],
		shape: { kind: "comparative" },
	},
	{
		id: "leaseCommitments",
		title: "Operating lease commitments",
		frameworks: SMALL,
		concepts: [
			[
				"FutureMinimumLeasePaymentsUnderNon-cancellableOperatingLeases",
				"Total future minimum lease payments",
			],
		],
		axes: ["MaturitiesOrExpirationPeriodsDimension"],
		shape: { kind: "comparative" },
	},
	{
		id: "commitments",
		title: "Financial commitments, guarantees and contingencies",
		frameworks: BOTH,
		concepts: [
			[
				"FinancialCommitmentsOtherThanCapitalCommitments",
				"Financial commitments",
			],
			["CapitalCommitments", "Capital commitments"],
			["ContingentLiabilities", "Contingent liabilities"],
			["OffBalanceSheetItems", "Off-balance sheet arrangements"],
			[
				"MaximumLiabilityUnderGuaranteesDirectors",
				"Guarantees given on behalf of directors",
			],
		],
		axes: [],
		shape: { kind: "comparative" },
	},
	{
		id: "directorsAdvances",
		title: "Advances and credits to directors",
		frameworks: BOTH,
		concepts: [
			["AdvancesCreditsDirectors", "Advances and credits outstanding"],
			["AdvancesCreditsMadeInPeriodDirectors", "Advanced in the period"],
			["AdvancesCreditsRepaidInPeriodDirectors", "Repaid in the period"],
			["AmountSpecificAdvanceOrCreditDirectors", "Advance or credit outstanding"],
			[
				"AmountSpecificAdvanceOrCreditMadeInPeriodDirectors",
				"Advance or credit made in the period",
			],
			[
				"AmountSpecificAdvanceOrCreditRepaidInPeriodDirectors",
				"Advance or credit repaid in the period",
			],
		],
		axes: ["EntityOfficersDimension"],
		shape: { kind: "comparative" },
	},
];
