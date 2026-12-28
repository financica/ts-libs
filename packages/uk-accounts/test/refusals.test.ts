import { describe, expect, it } from "vitest";
import {
	UkAccountsRefusedError,
	renderAccountsIxbrl,
	validateAccounts,
} from "../src/index.js";
import type { UkAccountsInput, UkFact } from "../src/index.js";
import { MICRO, SAMPLES, SMALL_FILLETED } from "./samples.js";

const codes = (input: UkAccountsInput) =>
	validateAccounts(input)
		.filter((finding) => finding.severity === "error")
		.map((finding) => finding.code);

const withFacts = (
	input: UkAccountsInput,
	change: (facts: UkFact[]) => UkFact[],
): UkAccountsInput => ({
	...input,
	facts: change(input.facts),
});

/** Small accounts whose reserves include item K IV and its subtotal. */
const reserves = (otherReserves: number) =>
	withFacts(SMALL_FILLETED, (facts) => [
		...facts.map((fact) =>
			fact.dimensions?.["EquityClassesDimension"] ===
				"RetainedEarningsAccumulatedLosses" && fact.period === "current"
				? { ...fact, value: fact.value - 5_000 }
				: fact,
		),
		{
			concept: "Equity",
			dimensions: { EquityClassesDimension: "CapitalRedemptionReserve" },
			period: "current",
			value: 5_000,
		},
		{
			concept: "Equity",
			dimensions: { EquityClassesDimension: "OtherReservesSubtotal" },
			period: "current",
			value: otherReserves,
		},
	]);

/** The micro sample with tangible assets shown on the face. */
const detail = (tangible: number) =>
	withFacts(MICRO, (facts) => [
		...facts,
		{
			concept: "PropertyPlantEquipment",
			period: "current",
			value: tangible,
		},
	]);

// Item J (accruals) moved to item I with its analysis: net assets keep.
const provisions = (other: number) =>
	withFacts(MICRO, (facts) =>
		facts.flatMap((fact) =>
			fact.concept === "AccruedLiabilitiesNotExpressedWithinCreditorsSubtotal"
				? [
						{
							...fact,
							concept: "ProvisionsForLiabilitiesBalanceSheetSubtotal",
						},
						{
							...fact,
							concept: "OtherProvisionsBalanceSheetSubtotal",
							value: fact.period === "current" ? other : fact.value,
						},
					]
				: [fact],
		),
	);

// SI 2008/409 Sch 1 para 5: an item with no amount in either year is not shown.
const nilResult = (priorTax: number) =>
	withFacts(SAMPLES["small-pl"], (facts) =>
		facts.flatMap((fact) => {
			if (fact.concept === "ProfitLoss") return [];
			if (fact.concept !== "TaxTaxCreditOnProfitOrLossOnOrdinaryActivities")
				return [fact];
			return [{ ...fact, value: fact.period === "current" ? 850_050 : priorTax }];
		}),
	);

describe("refusals", () => {
	it("refuses a concept the taxonomy does not have", () => {
		expect(
			codes(
				withFacts(MICRO, (facts) => [
					...facts,
					{ concept: "MadeUpConcept", period: "current", value: 1 },
				]),
			),
		).toEqual(["concept_unknown"]);
	});

	it("refuses a real concept that has no place in the layout", () => {
		const input = withFacts(MICRO, (facts) => [
			...facts,
			// A debtors analysis is a note the micro-entity formats do not have.
			{ concept: "OtherDebtors", period: "current", value: 1 },
		]);
		expect(codes(input)).toContain("concept_not_in_layout");
	});

	it("refuses a member that is not in the dimension's domain", () => {
		const input = withFacts(MICRO, (facts) =>
			facts.map((fact) =>
				fact.dimensions?.["MaturitiesOrExpirationPeriodsDimension"] ===
				"WithinOneYear"
					? {
							...fact,
							dimensions: {
								MaturitiesOrExpirationPeriodsDimension: "MotorVehicles",
							},
						}
					: fact,
			),
		);
		expect(codes(input)).toContain("dimension_invalid");
	});

	it("refuses a dimension the concept's hypercubes do not have", () => {
		const input = withFacts(MICRO, (facts) => [
			...facts,
			{
				concept: "FixedAssets",
				dimensions: { EntityOfficersDimension: "Director1" },
				period: "current",
				value: 1,
			},
		]);
		expect(codes(input)).toContain("dimension_invalid");
	});

	it("refuses a default member", () => {
		const input = withFacts(MICRO, (facts) =>
			facts.map((fact) =>
				fact.concept === "Equity" && fact.period === "current"
					? {
							...fact,
							dimensions: {
								EquityClassesDimension: "TotalEquityDefault",
							},
						}
					: fact,
			),
		);
		expect(codes(input)).toContain("dimension_default_member");
	});

	it("names the subtotal that does not add up", () => {
		const input = withFacts(MICRO, (facts) =>
			facts.map((fact) =>
				fact.concept === "NetCurrentAssetsLiabilities" &&
				fact.period === "prior"
					? { ...fact, value: fact.value + 100 }
					: fact,
			),
		);
		const findings = validateAccounts(input).filter(
			(finding) => finding.code === "subtotal_mismatch",
		);
		expect(findings.map((finding) => [finding.concept, finding.period])).toEqual([
			["NetCurrentAssetsLiabilities", "prior"],
			["TotalAssetsLessCurrentLiabilities", "prior"],
		]);
	});

	it("refuses net assets that differ from capital and reserves", () => {
		const input = withFacts(MICRO, (facts) =>
			facts.map((fact) =>
				fact.concept === "Equity" && fact.period === "current"
					? { ...fact, value: 0 }
					: fact,
			),
		);
		expect(
			validateAccounts(input).find(
				(finding) => finding.code === "subtotal_mismatch",
			)?.concept,
		).toBe("Equity");
	});

	it("refuses reserves that do not add up to total equity", () => {
		const input = withFacts(SMALL_FILLETED, (facts) =>
			facts.map((fact) =>
				fact.dimensions?.["EquityClassesDimension"] === "ShareCapital" &&
				fact.period === "current"
					? { ...fact, value: 200 }
					: fact,
			),
		);
		expect(
			validateAccounts(input).find(
				(finding) => finding.code === "subtotal_mismatch",
			)?.concept,
		).toBe("Equity");
	});

	it("counts the other reserves subtotal once, not on top of its components", () => {
		expect(codes(reserves(5_000))).toEqual([]);
		const findings = validateAccounts(reserves(6_000)).filter(
			(finding) => finding.code === "subtotal_mismatch",
		);
		expect(findings.map((finding) => finding.dimensions)).toContainEqual({
			EquityClassesDimension: "OtherReservesSubtotal",
		});
	});

	it("lets a micro-entity show fixed and current assets in greater detail, and checks the sum", () => {
		expect(codes(detail(3_499_200))).toEqual([]);
		expect(
			validateAccounts(detail(1)).find(
				(finding) => finding.code === "subtotal_mismatch",
			)?.concept,
		).toBe("FixedAssets");
	});

	it("lets a micro-entity analyse provisions on the face, and checks the sum", () => {
		expect(codes(provisions(530_000))).toEqual([]);
		expect(
			validateAccounts(provisions(1)).find(
				(finding) => finding.code === "subtotal_mismatch",
			)?.concept,
		).toBe("ProvisionsForLiabilitiesBalanceSheetSubtotal");
	});

	it("accepts a profit and loss account whose result is nil in both years without the line", () => {
		expect(codes(nilResult(-650_000))).toEqual([]);
		expect(codes(nilResult(0))).toContain("profit_and_loss_missing");
	});

	it("refuses LLP accounts as out of scope", () => {
		expect(
			codes({
				...MICRO,
				entity: {
					...MICRO.entity,
					legalForm: "LimitedLiabilityPartnershipLLP",
				},
			}),
		).toEqual(["out_of_scope"]);
	});

	it("refuses profit and loss facts when the profit and loss account is not delivered", () => {
		const input = withFacts(MICRO, (facts) => [
			...facts,
			{ concept: "TurnoverRevenue", period: "current", value: 100 },
		]);
		expect(codes(input)).toEqual(["profit_and_loss_not_filed"]);
	});

	it("refuses a P&L that does not add up", () => {
		const input = withFacts(SAMPLES["small-pl"], (facts) =>
			facts.map((fact) =>
				fact.concept === "GrossProfitLoss" && fact.period === "current"
					? { ...fact, value: 1 }
					: fact,
			),
		);
		expect(
			validateAccounts(input).find(
				(finding) => finding.code === "subtotal_mismatch",
			)?.concept,
		).toBe("GrossProfitLoss");
	});

	it("refuses a P&L mixing format 1 and format 2 items", () => {
		const input = withFacts(SAMPLES["small-pl"], (facts) => [
			...facts,
			{
				concept: "StaffCostsEmployeeBenefitsExpense",
				period: "current",
				value: 1,
			},
		]);
		expect(codes(input)).toContain("concept_not_in_layout");
	});

	it("refuses one figure given twice with different values", () => {
		const input = withFacts(MICRO, (facts) => [
			...facts,
			{ concept: "FixedAssets", period: "current", value: 1 },
		]);
		expect(codes(input)).toContain("fact_conflict");
	});

	it("refuses two tagging variants of one line", () => {
		const input = withFacts(MICRO, (facts) => [
			...facts,
			{
				concept: "Creditors",
				dimensions: {
					"FinancialInstrumentCurrentNon-currentDimension":
						"CurrentFinancialInstruments",
				},
				period: "current",
				value: 6_765_000,
			},
		]);
		expect(codes(input)).toContain("line_tagged_twice");
	});

	it("refuses fractional pence and prior facts without a prior period", () => {
		expect(
			codes(
				withFacts(MICRO, (facts) => [
					...facts,
					{ concept: "OffBalanceSheetItems", period: "current", value: 1.5 },
				]),
			),
		).toEqual(["value_not_integer"]);
		expect(
			codes({ ...MICRO, periods: { current: MICRO.periods.current } }),
		).toContain("prior_period_missing");
	});

	it("refuses missing mandatory content", () => {
		expect(codes({ ...MICRO, notes: {} })).toEqual(["employees_missing"]);
		expect(
			codes({
				...SMALL_FILLETED,
				notes: { averageNumberOfEmployees: { current: 1 } },
			}),
		).toEqual(["accounting_policies_missing"]);
		expect(
			codes(
				withFacts(MICRO, (facts) =>
					facts.filter((fact) => fact.concept !== "Equity"),
				),
			),
		).toContain("required_fact_missing");
		expect(codes({ ...SAMPLES["micro-pl"], facts: MICRO.facts })).toEqual([
			"profit_and_loss_missing",
			"profit_and_loss_missing",
		]);
	});

	it("refuses statements the directors do not make", () => {
		expect(
			codes({
				...MICRO,
				statements: { ...MICRO.statements, membersHaveNotRequiredAudit: false },
			}),
		).toEqual(["statement_missing"]);
		expect(
			codes({
				...MICRO,
				statements: { ...MICRO.statements, auditExemption: "s480" },
			}),
		).toEqual(["dormant_invalid"]);
	});

	it("refuses entity data Companies House would reject", () => {
		expect(
			codes({ ...MICRO, entity: { ...MICRO.entity, companyNumber: "123" } }),
		).toEqual(["input_invalid"]);
		expect(
			codes({
				...MICRO,
				entity: { ...MICRO.entity, signingDirector: "Someone Else" },
			}),
		).toEqual(["director_invalid"]);
		expect(
			codes({
				...MICRO,
				entity: { ...MICRO.entity, approvalDate: "2026-01-01" },
			}),
		).toEqual(["input_invalid"]);
	});

	it("refuses an unsupported taxonomy year", () => {
		expect(codes({ ...MICRO, taxonomyYear: 2027 as 2026 })).toEqual([
			"taxonomy_year_unsupported",
		]);
	});

	it("makes renderAccountsIxbrl throw with the findings", () => {
		const input = withFacts(MICRO, (facts) => [
			...facts,
			{ concept: "MadeUpConcept", period: "current", value: 1 },
		]);
		expect(() => renderAccountsIxbrl(input)).toThrow(UkAccountsRefusedError);
		try {
			renderAccountsIxbrl(input);
		} catch (error) {
			expect(
				error instanceof UkAccountsRefusedError && error.findings[0]?.concept,
			).toBe("MadeUpConcept");
		}
	});
});
