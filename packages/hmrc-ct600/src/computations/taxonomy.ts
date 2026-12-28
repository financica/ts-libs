/**
 * The HMRC Corporation Tax computational taxonomy (ct-comp) this package tags
 * computations with.
 *
 * Version: "Corporation Tax computational 2025" (CT2025-v1.0.0, formal version
 * date 2025-01-01). HMRC's "Taxonomies accepted by HMRC" page (updated 17 April
 * 2026, section 1.1) lists it for accounting periods starting on or after
 * 1 April 2015 with no end date, while CT2024 is accepted only for accounting
 * periods ending on or before 31 March 2026. A computation on an older
 * taxonomy for a later period is rejected (CT online validation rule 3320,
 * "Out of date taxonomy - Computations", CT online valid rules v1.17a). So
 * 2025 is the one version that serves every period the engine computes. (The
 * full expensing and 50% special rate allowance concepts this package tags
 * exist in CT2024 too; neither version has a concept for the 40% main rate
 * first-year allowance of CAA 2001 s45U, which the engine never claims.)
 *
 * HMRC publishes no download link for CT2025: its Software Developers Support
 * Team sends `CT2025-v1.0.0.zip` to registered developers (see README).
 */

export const CT_COMP_VERSION = "2025";
export const CT_COMP_NAMESPACE = "http://www.hmrc.gov.uk/schemas/ct/comp/2025-01-01";
export const CT_COMP_ENTRY_POINT =
	"http://www.hmrc.gov.uk/schemas/ct/comp/2025-01-01/ct-comp-2025.xsd";
/** SHA-256 of the CT2025-v1.0.0.zip package HMRC's SDST distributes. */
export const CT_COMP_PACKAGE_SHA256 =
	"6a4e33434c3e546d664b7344b4490b87b95d854a41ed232f894d274e1fa8c604";

/** Entity identifier scheme: HMRC Inline XBRL style guide v2.2 section 5.1. */
export const COMPANIES_HOUSE_SCHEME = "http://www.companieshouse.gov.uk/";

/**
 * Which hypercube a concept is reported in, and so which context it takes:
 * `info` is the company information hypercube (an instant at the period end),
 * `company` and `trade` are durations with `BusinessTypeDimension` set to
 * `Company` or `Trade` (the trade also carries the UK territory and the typed
 * business name), `participator` adds the typed `ParticipatorDimension`.
 */
export type ConceptPlace = "info" | "company" | "trade" | "participator";

export type ConceptKind =
	| "monetary"
	| "string"
	| "date"
	| "boolean"
	| "integer"
	| "decimal"
	| "gYear";

export interface ConceptDefinition {
	kind: ConceptKind;
	periodType: "duration" | "instant";
	place: ConceptPlace;
}

const monetary = (
	place: ConceptPlace,
	periodType: "duration" | "instant" = "duration",
): ConceptDefinition => ({
	kind: "monetary",
	periodType,
	place,
});

/**
 * Every ct-comp concept the renderer emits, with the period type and item
 * type the taxonomy schema declares for it. Concept names follow "HMRC
 * Prescription of Computations" (CT computations format version 1.1, November
 * 2025), which names the tag for each line of the accounts adjustments and
 * capital allowances schedules.
 */
export const CONCEPTS = {
	// Company information (all instants at the end of the period, except the partner flag).
	CompanyName: { kind: "string", periodType: "instant", place: "info" },
	TaxReference: { kind: "string", periodType: "instant", place: "info" },
	PeriodOfAccountStartDate: { kind: "date", periodType: "instant", place: "info" },
	PeriodOfAccountEndDate: { kind: "date", periodType: "instant", place: "info" },
	StartOfPeriodCoveredByReturn: {
		kind: "date",
		periodType: "instant",
		place: "info",
	},
	EndOfPeriodCoveredByReturn: { kind: "date", periodType: "instant", place: "info" },
	CompanyIsAPartnerInAFirm: {
		kind: "boolean",
		periodType: "duration",
		place: "company",
	},
	NameOfProductionSoftware: { kind: "string", periodType: "instant", place: "info" },
	VersionOfProductionSoftware: {
		kind: "string",
		periodType: "instant",
		place: "info",
	},
	TextNote: { kind: "string", periodType: "duration", place: "company" },

	// Section 1: accounts adjustments (trade).
	DescriptionOfTrade: { kind: "string", periodType: "duration", place: "trade" },
	ProfitLossPerAccounts: monetary("trade"),
	"AdjustmentsNon-tradingLoanRelationshipCreditsPerAccounts": monetary("trade"),
	AdjustmentsPropertyReceiptsPerAccounts: monetary("trade"),
	AdjustmentsOtherIncomeNotTaxable: monetary("trade"),
	AdjustmentsLossOrProfitOnSale: monetary("trade"),
	AdjustmentsCapitalExpenditure: monetary("trade"),
	AdjustmentsOtherExpenditureNotWhollyAndExclusivelyForPurposesOfTradeOrBusiness:
		monetary("trade"),
	AdjustmentsDepreciation: monetary("trade"),
	AdjustmentsAmortisation: monetary("trade"),
	AdjustmentsDonations: monetary("trade"),
	AdjustmentsEntertaining: monetary("trade"),
	AdjustmentsPenaltiesAndFines: monetary("trade"),
	AdjustedProfitOrLossBeforeAccountingPeriodAdjustments: monetary("trade"),
	AdjustedProfitForThePeriod: monetary("trade"),
	AdjustedLossOfPeriod: monetary("trade"),

	// Section 2: capital allowances (trade).
	TotalCapitalAllowances: monetary("trade"),
	TotalBalancingCharges: monetary("trade"),
	MainPoolCarsWithLowCO2EmissionsFirstYearExpenditure: monetary("trade"),
	MainPoolFYAForCarsWithLowCO2Emissions: monetary("trade"),
	SpecialRatePoolTotal50PercentFirstYearAllowanceExpenditure: monetary("trade"),
	SpecialRatePoolTotal50PercentFirstYearAllowance: monetary("trade"),
	MainPoolTotalExpenditureQualifyingForFullExpensing: monetary("trade"),
	MainPoolTotalFullExpensingAllowance: monetary("trade"),
	MainPoolTotalExpenditureQualifyingForFYA: monetary("trade"),
	MainPoolTotalFirstYearAllowances: monetary("trade"),
	SpecialRatePoolBalancingChargeInRespectOf50PercentFirstYearAllowance:
		monetary("trade"),
	MainPoolBalancingChargesInRespectOfFullExpensing: monetary("trade"),
	MainPoolWrittenDownValue: monetary("trade", "instant"),
	MainPoolExpenditureQualifyingForWritingDownAllowance: monetary("trade"),
	MainPoolExpenditureQualifyingForAnnualInvestmentAllowance: monetary("trade"),
	MainPoolAnnualInvestmentAllowance: monetary("trade"),
	MainPoolTotalDisposalReceipts: monetary("trade"),
	MainPoolWritingDownAllowances: monetary("trade"),
	MainPoolBalancingAllowances: monetary("trade"),
	MainPoolBalancingCharges: monetary("trade"),
	MainPoolTotalFYAAndWDA: monetary("trade"),
	MainPoolTotalAllowances: monetary("trade"),
	SpecialRatePoolWrittenDownValue: monetary("trade", "instant"),
	SpecialRatePoolThermalInsulationExpenditure: monetary("trade"),
	SpecialRatePoolIntegralFeaturesExpenditure: monetary("trade"),
	SpecialRatePoolLongLifeAssetExpenditure: monetary("trade"),
	SpecialRatePoolExpenditureOnACarThatIsNotAMainRateCar: monetary("trade"),
	SpecialRatePoolExpenditureOnTheProvisionOfSolarPanels: monetary("trade"),
	SpecialRatePoolTotalSpecialRateExpenditure: monetary("trade"),
	SpecialRatePoolExpenditureQualifyingForAnnualInvestmentAllowance: monetary("trade"),
	SpecialRatePoolAnnualInvestmentAllowance: monetary("trade"),
	SpecialRatePoolTotalDisposalReceipts: monetary("trade"),
	SpecialRatePoolWritingDownAllowance: monetary("trade"),
	SpecialRatePoolBalancingAllowance: monetary("trade"),
	SpecialRatePoolBalancingCharge: monetary("trade"),
	SpecialRatePoolTotalAllowances: monetary("trade"),
	ShortLifeAssetsWrittenDownValue: monetary("trade", "instant"),
	ShortLifeAssetsExpenditureQualifyingForWritingDownAllowance: monetary("trade"),
	ShortLifeAssetsExpenditureQualifyingForAnnualInvestmentAllowance: monetary("trade"),
	ShortLifeAssetsAnnualInvestmentAllowance: monetary("trade"),
	ShortLifeAssetsWritingDownAllowances: monetary("trade"),
	ShortLifeAssetsTotalDisposalReceipts: monetary("trade"),
	ShortLifeAssetsBalancingAllowances: monetary("trade"),
	ShortLifeAssetsTotalBalancingCharges: monetary("trade"),
	ShortLifeAssetsTotalAllowances: monetary("trade"),
	ShortLifeAssetsNumberOfSingleAssetPools: {
		kind: "integer",
		periodType: "duration",
		place: "trade",
	},

	// Losses of the trade, split by the loss reform dimension (pre or post 1 April 2017).
	BalanceOfLossesBroughtForwardCarriedForward: monetary("trade", "instant"),
	LossesUsedAgainstTradingProfits: monetary("trade"),
	LossesUsedAgainstTotalProfits: monetary("trade"),
	LossesCarriedBack: monetary("trade"),

	// Tax calculation (company).
	NetTradingProfits: monetary("company"),
	TradingLossesBroughtForwardSetAgainstTradingProfits: monetary("company"),
	"ProfitsAndGainsFromNon-tradingLoanRelationships": monetary("company"),
	IncomeFromAPropertyBusiness: monetary("company"),
	ProfitsBeforeOtherDeductionsAndReliefs: monetary("company"),
	TradingLossesOfThisOrLaterAP: monetary("company"),
	TradingLossesBroughtForwardSetAgainstTotalProfits: monetary("company"),
	TotalDeductionsAndReliefs: monetary("company"),
	ProfitsBeforeChargesAndGroupRelief: monetary("company"),
	QualifyingDonations: monetary("company"),
	TotalProfitsChargeableToCorporationTax: monetary("company"),
	ExemptABGHDistributions: monetary("company"),
	NumberOfAssociatedCompaniesInThisPeriod: {
		kind: "integer",
		periodType: "duration",
		place: "company",
	},
	NumberOfAssociatedCompaniesInFY1: {
		kind: "integer",
		periodType: "duration",
		place: "company",
	},
	NumberOfAssociatedCompaniesInFY2: {
		kind: "integer",
		periodType: "duration",
		place: "company",
	},
	FinancialYear1CoveredByTheReturn: {
		kind: "gYear",
		periodType: "duration",
		place: "company",
	},
	FinancialYear2CoveredByTheReturn: {
		kind: "gYear",
		periodType: "duration",
		place: "company",
	},
	FY1AmountOfProfitChargeableAtFirstRate: monetary("company"),
	FY1FirstRateOfTax: { kind: "decimal", periodType: "duration", place: "company" },
	FY1TaxAtFirstRate: monetary("company"),
	FY1AmountOfProfitChargeableAtSecondRate: monetary("company"),
	FY1SecondRateOfTax: { kind: "decimal", periodType: "duration", place: "company" },
	FY1TaxAtSecondRate: monetary("company"),
	FY1AmountOfProfitChargeableAtThirdRate: monetary("company"),
	FY1ThirdRateOfTax: { kind: "decimal", periodType: "duration", place: "company" },
	FY1TaxAtThirdRate: monetary("company"),
	FY2AmountOfProfitChargeableAtFirstRate: monetary("company"),
	FY2FirstRateOfTax: { kind: "decimal", periodType: "duration", place: "company" },
	FY2TaxAtFirstRate: monetary("company"),
	FY2AmountOfProfitChargeableAtSecondRate: monetary("company"),
	FY2SecondRateOfTax: { kind: "decimal", periodType: "duration", place: "company" },
	FY2TaxAtSecondRate: monetary("company"),
	FY2AmountOfProfitChargeableAtThirdRate: monetary("company"),
	FY2ThirdRateOfTax: { kind: "decimal", periodType: "duration", place: "company" },
	FY2TaxAtThirdRate: monetary("company"),
	CorporationTaxChargeable: monetary("company"),
	NetCorporationTaxPayable: monetary("company"),
	TaxPayableOnLoansToParticipators: monetary("company"),
	TaxChargeable: monetary("company"),
	TaxPayable: monetary("company"),

	// Loans to participators (CT600A), one context per participator.
	NameOfParticipator: {
		kind: "string",
		periodType: "duration",
		place: "participator",
	},
	LoansMadeAndOutstanding: monetary("participator"),
	CurrentPeriodLoansRepaidWithin9Months: monetary("participator"),
	CurrentPeriodLoansReleasedOrWrittenOffWithin9Months: monetary("participator"),
	TotalRepaidOrReleasedWithin9Months: monetary("participator"),
	LoanToParticipatorAmountTaxable: monetary("participator"),
	LoanToParticipatorTaxRate: {
		kind: "decimal",
		periodType: "duration",
		place: "participator",
	},
	LoanToParticipatorTaxPayable: monetary("participator"),
} as const satisfies Record<string, ConceptDefinition>;

export type ConceptName = keyof typeof CONCEPTS;
