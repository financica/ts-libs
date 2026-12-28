import type { UkAccountsInput, UkFact } from "../src/index.js";

/**
 * Made-up companies, for finding bugs only. Figures are in pence; the micro
 * balance sheet follows the shape of a real micro filing (accruals shown as
 * item J, creditors by maturity).
 */
const f = (
	concept: string,
	current: number | undefined,
	prior: number | undefined,
	dimensions?: Record<string, string>,
): UkFact[] => {
	const out: UkFact[] = [];
	if (current !== undefined)
		out.push({
			concept,
			period: "current",
			value: current,
			...(dimensions ? { dimensions } : {}),
		});
	if (prior !== undefined)
		out.push({
			concept,
			period: "prior",
			value: prior,
			...(dimensions ? { dimensions } : {}),
		});
	return out;
};

const WITHIN = { MaturitiesOrExpirationPeriodsDimension: "WithinOneYear" };
const AFTER = { MaturitiesOrExpirationPeriodsDimension: "AfterOneYear" };

const PERIODS = {
	current: { start: "2025-04-01", end: "2026-03-31" },
	prior: { start: "2024-04-01", end: "2025-03-31" },
};

const STATEMENTS = {
	auditExemption: "s477" as const,
	membersHaveNotRequiredAudit: true,
	directorsAcknowledgeResponsibilities: true,
	preparedUnderSmallCompaniesRegime: true,
	profitAndLossFiled: false,
};

export const MICRO: UkAccountsInput = {
	framework: "FRS105",
	taxonomyYear: 2026,
	entity: {
		name: "Example Micro Ltd",
		companyNumber: "SC123456",
		registeredOffice: {
			line1: "1 High Street",
			town: "Edinburgh",
			postcode: "EH1 1AA",
		},
		countryOfIncorporation: "Scotland",
		principalActivity: "Software consultancy",
		directors: ["Ada Example"],
		signingDirector: "Ada Example",
		approvalDate: "2026-09-15",
	},
	periods: PERIODS,
	statements: STATEMENTS,
	notes: { averageNumberOfEmployees: { current: 1, prior: 1 } },
	software: { name: "Financica", version: "0.1.0" },
	facts: [
		...f("FixedAssets", 3_499_200, 4_511_800),
		...f("CurrentAssets", 2_071_600, 1_354_800),
		...f("Creditors", 6_765_000, 4_115_900, WITHIN),
		...f("NetCurrentAssetsLiabilities", -4_693_400, -2_761_100),
		...f("TotalAssetsLessCurrentLiabilities", -1_194_200, 1_750_700),
		...f("Creditors", 3_664_200, 6_035_000, AFTER),
		...f("AccruedLiabilitiesNotExpressedWithinCreditorsSubtotal", 530_000, 334_000),
		...f("NetAssetsLiabilities", -5_388_400, -4_618_300),
		...f("Equity", -5_388_400, -4_618_300),
		...f("AdvancesCreditsDirectors", 276_600, 36_600, {
			EntityOfficersDimension: "Director1",
		}),
	],
};

export const MICRO_WITH_PL: UkAccountsInput = {
	...MICRO,
	statements: { ...STATEMENTS, profitAndLossFiled: true },
	facts: [
		...MICRO.facts,
		...f("TurnoverRevenue", 4_813_300, 3_812_300),
		...f("RawMaterialsConsumablesUsed", 80_500, 0),
		...f("StaffCostsEmployeeBenefitsExpense", 3_728_700, 2_802_800),
		...f("DepreciationAmortisationImpairmentExpense", 0, 2_900),
		...f("OtherOperatingExpensesFormat2", 1_712_100, 1_771_600),
		...f("TaxTaxCreditOnProfitOrLossOnOrdinaryActivities", 0, 0),
		...f("ProfitLoss", -708_000, -765_000),
	],
};

const SMALL_BALANCE_SHEET: UkFact[] = [
	...f("PropertyPlantEquipment", 277_500, 555_000),
	...f("FixedAssets", 277_500, 555_000),
	...f("Debtors", 3_332_800, 3_332_800),
	...f("CashBankOnHand", 544_600, 0),
	...f("CurrentAssets", 3_877_400, 3_332_800),
	...f("Creditors", 1_269_900, 1_269_900, WITHIN),
	...f("NetCurrentAssetsLiabilities", 2_607_500, 2_062_900),
	...f("TotalAssetsLessCurrentLiabilities", 2_885_000, 2_617_900),
	...f("Creditors", 2_955_400, 3_500_000, AFTER),
	...f("NetAssetsLiabilities", -70_400, -882_100),
	...f("Equity", 100, 100, { EquityClassesDimension: "ShareCapital" }),
	...f("Equity", -70_500, -882_200, {
		EquityClassesDimension: "RetainedEarningsAccumulatedLosses",
	}),
	...f("Equity", -70_400, -882_100),
	// Notes.
	...f("PropertyPlantEquipmentGrossCost", 1_110_000, 1_110_000, {
		PropertyPlantEquipmentClassesDimension: "MotorVehicles",
	}),
	...f("AccumulatedDepreciationImpairmentPropertyPlantEquipment", 832_500, 555_000, {
		PropertyPlantEquipmentClassesDimension: "MotorVehicles",
	}),
	...f(
		"IncreaseFromDepreciationChargeForYearPropertyPlantEquipment",
		277_500,
		undefined,
		{
			PropertyPlantEquipmentClassesDimension: "MotorVehicles",
		},
	),
	...f("PropertyPlantEquipment", 277_500, 555_000, {
		PropertyPlantEquipmentClassesDimension: "MotorVehicles",
	}),
	...f("TradeDebtorsTradeReceivables", 2_638_000, 2_638_000, WITHIN),
	...f("AmountsOwedByDirectors", 694_800, 694_800, WITHIN),
	...f("BankBorrowingsOverdrafts", 1_000_000, 1_000_000, WITHIN),
	...f("AccruedLiabilitiesDeferredIncome", 269_900, 269_900, WITHIN),
	...f("BankBorrowingsOverdrafts", 2_955_400, 3_500_000, AFTER),
	...f(
		"FutureMinimumLeasePaymentsUnderNon-cancellableOperatingLeases",
		1_200_000,
		1_800_000,
		{
			MaturitiesOrExpirationPeriodsDimension: "BetweenOneFiveYears",
		},
	),
];

const SMALL_NOTES = {
	averageNumberOfEmployees: { current: 3, prior: 2 },
	accountingPolicies: [
		{
			heading: "Turnover",
			text: "Turnover is the fair value of consideration received or receivable for services provided, net of VAT.",
			concept: "RevenueRecognitionPolicy",
		},
		{
			heading: "Tangible fixed assets",
			text: "Motor vehicles are depreciated at 25% a year on cost.",
		},
	],
	textNotes: [
		{
			heading: "Financial commitments, guarantees and contingencies",
			text: "The bank loan is secured by a fixed charge over the motor vehicles.",
			concept: "DescriptionFinancialCommitmentsOtherThanCapitalCommitments",
		},
	],
};

export const SMALL_FILLETED: UkAccountsInput = {
	framework: "FRS102-1A",
	taxonomyYear: 2025,
	entity: {
		name: "Example Maintenance Ltd",
		companyNumber: "01234567",
		registeredOffice: {
			line1: "27 Example Street",
			line2: "Unit 4",
			town: "London",
			postcode: "N1 1AA",
		},
		countryOfIncorporation: "EnglandWales",
		principalActivity: "Building maintenance",
		directors: ["Bea Example", "Cal Example"],
		signingDirector: "Cal Example",
		approvalDate: "2026-10-28",
	},
	periods: PERIODS,
	statements: STATEMENTS,
	notes: SMALL_NOTES,
	facts: SMALL_BALANCE_SHEET,
};

export const SMALL_WITH_PL: UkAccountsInput = {
	...SMALL_FILLETED,
	taxonomyYear: 2026,
	statements: { ...STATEMENTS, profitAndLossFiled: true },
	facts: [
		...SMALL_BALANCE_SHEET,
		...f("TurnoverRevenue", 12_000_050, 10_000_000),
		...f("CostSales", 4_000_000, 3_500_000),
		...f("GrossProfitLoss", 8_000_050, 6_500_000),
		...f("AdministrativeExpenses", 7_000_000, 6_900_000),
		...f("OtherOperatingIncomeFormat1", 50_000, 0),
		...f("OperatingProfitLoss", 1_050_050, -400_000),
		...f("InterestPayableSimilarChargesFinanceCosts", 200_000, 250_000),
		...f("ProfitLossOnOrdinaryActivitiesBeforeTax", 850_050, -650_000),
		...f("TaxTaxCreditOnProfitOrLossOnOrdinaryActivities", 38_350, 0),
		...f("ProfitLoss", 811_700, -650_000),
		...f("ProfitLoss", 811_700, -650_000, {
			EquityClassesDimension: "RetainedEarningsAccumulatedLosses",
		}),
	],
};

export const DORMANT: UkAccountsInput = {
	framework: "FRS102-1A",
	taxonomyYear: 2026,
	entity: {
		name: "Example Dormant Ltd",
		companyNumber: "05443828",
		directors: ["Dan Example", "Eve Example"],
		signingDirector: "Dan Example",
		approvalDate: "2026-06-30",
	},
	periods: {
		current: { start: "2025-06-01", end: "2026-05-31" },
		prior: { start: "2024-06-01", end: "2025-05-31" },
	},
	dormant: { neverTraded: true },
	statements: { ...STATEMENTS, auditExemption: "s480" },
	notes: {
		accountingPolicies: [
			{
				heading: "Basis of preparation",
				text: "The accounts are prepared under the historical cost convention.",
			},
		],
	},
	facts: [
		...f("CalledUpShareCapitalNotPaidNotExpressedAsCurrentAsset", 200, 200),
		...f("TotalAssetsLessCurrentLiabilities", 200, 200),
		...f("NetAssetsLiabilities", 200, 200),
		...f("Equity", 200, 200, { EquityClassesDimension: "ShareCapital" }),
		...f("Equity", 200, 200),
	],
};

export const SAMPLES = {
	micro: MICRO,
	"micro-pl": MICRO_WITH_PL,
	"small-filleted": SMALL_FILLETED,
	"small-pl": SMALL_WITH_PL,
	dormant: DORMANT,
};
