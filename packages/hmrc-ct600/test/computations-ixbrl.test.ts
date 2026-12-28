import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	buildComputationsDocument,
	MANDATORY_CONCEPTS,
	renderComputationsIxbrl,
	serializeComputationsDocument,
	validateComputationsDocument,
} from "../src/computations/index.js";
import type {
	ComputationsCompany,
	ComputationsDocument,
	CtCompConcept,
	Fact,
} from "../src/computations/index.js";
import type { CtComputation, CtInput } from "../src/engine/types.js";
import { computed, gbp } from "./engine-helpers.js";

const COMPANY: ComputationsCompany = {
	name: "Example Trading Ltd",
	utr: "1234567890",
	companyNumber: "01234567",
	tradeName: "Software consultancy",
	software: { name: "Financica", version: "0.1.0" },
};

/** A trading company with adjustments, every kind of allowance, losses, donations and a participator loan. */
const RICH: CtInput = {
	period: { start: "2025-04-01", end: "2026-03-31" },
	accountingProfitBeforeTax: gbp(120_000),
	addBacks: [
		{ kind: "depreciation", amount: gbp(8_000) },
		{ kind: "client-entertaining", amount: gbp(1_250.5) },
		{ kind: "fines-and-penalties", amount: gbp(300) },
		{ kind: "political-donations", amount: gbp(200) },
		{ kind: "charitable-donations", amount: gbp(1_000) },
		{ kind: "loss-on-disposal", amount: gbp(500) },
	],
	deductions: [{ kind: "interest-receivable", amount: gbp(1_200) }],
	nonTradingIncome: { interest: gbp(1_200) },
	capitalAllowances: {
		mainPoolBroughtForward: gbp(20_000),
		specialRatePoolBroughtForward: gbp(5_000),
		additions: [
			{
				id: "van",
				kind: "plant-and-machinery",
				date: "2025-06-01",
				cost: gbp(30_000),
				newAndUnused: false,
			},
			{
				id: "lift",
				kind: "integral-feature",
				date: "2025-07-01",
				cost: gbp(12_000),
				newAndUnused: true,
			},
			{
				id: "ev",
				kind: "car",
				date: "2025-08-01",
				cost: gbp(40_000),
				newAndUnused: true,
				co2GramsPerKm: 0,
			},
		],
		disposals: [
			{
				id: "old",
				date: "2025-09-01",
				proceeds: gbp(2_000),
				originalCost: gbp(10_000),
				pool: "main",
			},
		],
	},
	losses: { broughtForwardPost2017: gbp(10_000) },
	qualifyingCharitableDonations: gbp(1_000),
	associatedCompanies: 1,
	loansToParticipators: {
		loans: [
			{
				participator: "Jane Smith",
				date: "2025-05-01",
				amount: gbp(12_000),
				repayments: [
					{ date: "2026-06-30", amount: gbp(2_000), kind: "repaid" },
				],
			},
		],
	},
};

function facts(doc: ComputationsDocument): Fact[] {
	const out: Fact[] = [...doc.hidden];
	for (const row of [...doc.header, ...doc.tables.flatMap((table) => table.rows)]) {
		for (const cell of row.cells) if (cell.kind === "fact") out.push(cell.fact);
	}
	return out;
}

/** The monetary values tagged with a concept, one per distinct context. */
function amounts(
	doc: ComputationsDocument,
	concept: CtCompConcept,
	time = "duration",
): number[] {
	const values = new Map<string, number>();
	for (const fact of facts(doc)) {
		if (
			fact.concept !== concept ||
			fact.context.time !== time ||
			fact.value.kind !== "monetary"
		)
			continue;
		values.set(JSON.stringify(fact.context), fact.value.pence);
	}
	return [...values.values()];
}

const one = (
	doc: ComputationsDocument,
	concept: CtCompConcept,
	time = "duration",
): number | undefined => {
	const values = amounts(doc, concept, time);
	expect(values.length).toBeLessThanOrEqual(1);
	return values[0];
};

describe("computations document from the engine", () => {
	const computation = computed(RICH);
	const doc = buildComputationsDocument(RICH, computation, COMPANY);
	const boxes = computation.boxes;

	it("tags every mandatory item and passes the local checks against its CT600", () => {
		const tagged = new Set(facts(doc).map((fact) => fact.concept));
		for (const concept of MANDATORY_CONCEPTS)
			expect(tagged.has(concept)).toBe(true);
		expect(
			validateComputationsDocument(doc, {
				utr: COMPANY.utr,
				periodEnd: RICH.period.end,
			}),
		).toEqual([]);
	});

	it("carries the accounts adjustments from the input, one fact per typed kind", () => {
		expect(one(doc, "ProfitLossPerAccounts")).toBe(RICH.accountingProfitBeforeTax);
		expect(one(doc, "AdjustmentsDepreciation")).toBe(gbp(8_000));
		expect(one(doc, "AdjustmentsEntertaining")).toBe(gbp(1_250.5));
		expect(one(doc, "AdjustmentsPenaltiesAndFines")).toBe(gbp(300));
		// Political and charitable donations share the donations line.
		expect(one(doc, "AdjustmentsDonations")).toBe(gbp(1_200));
		expect(one(doc, "AdjustmentsLossOrProfitOnSale")).toBe(gbp(500));
		expect(
			one(doc, "AdjustmentsNon-tradingLoanRelationshipCreditsPerAccounts"),
		).toBe(gbp(1_200));
		expect(one(doc, "AdjustedProfitOrLossBeforeAccountingPeriodAdjustments")).toBe(
			computation.adjustedProfitBeforeCapitalAllowances,
		);
		expect(one(doc, "AdjustedProfitForThePeriod")).toBe(computation.tradingResult);
		expect(one(doc, "AdjustedLossOfPeriod")).toBeUndefined();
	});

	it("carries the capital allowances of the engine", () => {
		const ca = computation.capitalAllowances;
		expect(one(doc, "TotalCapitalAllowances")).toBe(ca.totalAllowances);
		expect(one(doc, "MainPoolFYAForCarsWithLowCO2Emissions")).toBe(
			ca.zeroEmissionCarFya,
		);
		expect(one(doc, "MainPoolWrittenDownValue", "opening")).toBe(gbp(20_000));
		expect(one(doc, "MainPoolWrittenDownValue", "closing")).toBe(
			ca.mainPool.carriedForward,
		);
		expect(one(doc, "MainPoolWritingDownAllowances")).toBe(ca.mainPool.allowance);
		expect(one(doc, "MainPoolTotalDisposalReceipts")).toBe(ca.mainPool.disposals);
		expect(one(doc, "SpecialRatePoolWrittenDownValue", "closing")).toBe(
			ca.specialRatePool.carriedForward,
		);
		expect(one(doc, "SpecialRatePoolIntegralFeaturesExpenditure")).toBe(
			gbp(12_000),
		);
		const aia =
			(one(doc, "MainPoolAnnualInvestmentAllowance") ?? 0) +
			(one(doc, "SpecialRatePoolAnnualInvestmentAllowance") ?? 0);
		expect(aia).toBe(ca.aia);
		expect(
			(one(doc, "MainPoolTotalAllowances") ?? 0) +
				(one(doc, "SpecialRatePoolTotalAllowances") ?? 0),
		).toBe(ca.totalAllowances);
	});

	it("carries the CT600 boxes of the tax calculation", () => {
		expect(one(doc, "NetTradingProfits")).toBe(boxes.b165);
		expect(one(doc, "ProfitsAndGainsFromNon-tradingLoanRelationships")).toBe(
			boxes.b170,
		);
		expect(one(doc, "ProfitsBeforeOtherDeductionsAndReliefs")).toBe(boxes.b235);
		expect(one(doc, "TradingLossesBroughtForwardSetAgainstTotalProfits")).toBe(
			boxes.b285,
		);
		expect(one(doc, "QualifyingDonations")).toBe(boxes.b305);
		expect(one(doc, "TotalProfitsChargeableToCorporationTax")).toBe(boxes.b315);
		expect(one(doc, "CorporationTaxChargeable")).toBe(boxes.b440);
		expect(one(doc, "TaxPayableOnLoansToParticipators")).toBe(boxes.b480);
		expect(one(doc, "TaxPayable")).toBe(boxes.b525);
		const firstYear = boxes.financialYears[0];
		expect(one(doc, "FY1AmountOfProfitChargeableAtFirstRate")).toBe(
			firstYear?.rows[0]?.profit,
		);
		expect(one(doc, "FY1TaxAtFirstRate")).toBe(firstYear?.rows[0]?.tax);
		const rate = facts(doc).find(
			(fact) => fact.concept === "FY1FirstRateOfTax",
		)?.value;
		expect(rate).toEqual({
			kind: "rate",
			basisPoints: firstYear?.rows[0]?.rateBasisPoints,
		});
	});

	it("explains marginal relief in a tagged text note only when there is some", () => {
		expect(computation.marginalRelief).toBeGreaterThan(0);
		expect(facts(doc).filter((fact) => fact.concept === "TextNote")).toHaveLength(
			1,
		);
		const small = computed({
			period: RICH.period,
			accountingProfitBeforeTax: gbp(20_000),
			associatedCompanies: 0,
		});
		const smallDoc = buildComputationsDocument(
			{
				period: RICH.period,
				accountingProfitBeforeTax: gbp(20_000),
				associatedCompanies: 0,
			},
			small,
			COMPANY,
		);
		expect(facts(smallDoc).some((fact) => fact.concept === "TextNote")).toBe(false);
	});

	it("tags the participator loan under its own typed member", () => {
		const loan = facts(doc).filter((fact) => fact.context.place === "participator");
		expect(
			loan.find((fact) => fact.concept === "NameOfParticipator")?.value,
		).toEqual({ kind: "string", text: "Jane Smith" });
		expect(one(doc, "LoansMadeAndOutstanding")).toBe(gbp(12_000));
		expect(one(doc, "CurrentPeriodLoansRepaidWithin9Months")).toBe(gbp(2_000));
		expect(one(doc, "LoanToParticipatorAmountTaxable")).toBe(gbp(10_000));
		// 33.75% of GBP 10,000 (CTA 2010 s455(3)).
		expect(one(doc, "LoanToParticipatorTaxPayable")).toBe(gbp(3_375));
	});

	it("renders well-formed XHTML with one context per place and no named entities", () => {
		const html = serializeComputationsDocument(doc);
		expect(html).toContain(
			'xlink:href="http://www.hmrc.gov.uk/schemas/ct/comp/2025-01-01/ct-comp-2025.xsd"',
		);
		expect(html).not.toMatch(/&(?!amp;|lt;|gt;|quot;|#\d+;)/);
		const ids = [...html.matchAll(/<xbrli:context id="([^"]+)"/g)].map(
			(match) => match[1],
		);
		expect(new Set(ids).size).toBe(ids.length);
		for (const ref of new Set(
			[...html.matchAll(/contextRef="([^"]+)"/g)].map((match) => match[1]),
		)) {
			expect(ids).toContain(ref);
		}
		// The brought-forward balance sits at the instant before the period (technical pack 2.0 section 4.2).
		expect(html).toContain("<xbrli:instant>2025-03-31</xbrli:instant>");
		assertWellFormed(html);
	});
});

describe("computations document with short-life assets", () => {
	const input: CtInput = {
		period: { start: "2025-04-01", end: "2026-03-31" },
		accountingProfitBeforeTax: gbp(60_000),
		associatedCompanies: 0,
		capitalAllowances: {
			annualInvestmentAllowanceAllocated: gbp(1_000),
			singleAssetPools: [
				{
					id: "laptops",
					kind: "short-life-asset",
					writtenDownValue: gbp(1_500),
					cutOff: "2032-03-31",
				},
			],
			additions: [
				{
					id: "glasses",
					kind: "plant-and-machinery",
					date: "2025-09-01",
					cost: gbp(1_200),
					newAndUnused: false,
					shortLifeAsset: true,
				},
			],
			disposals: [
				{
					id: "laptops-sold",
					date: "2026-01-15",
					proceeds: gbp(200),
					originalCost: gbp(3_000),
					pool: "single-asset",
					singleAssetPoolId: "laptops",
				},
			],
		},
	};
	const computation = computed(input);
	const doc = buildComputationsDocument(input, computation, COMPANY);

	it("tags the AIA, the pooled rest, the WDA and the balancing allowance of the short-life asset pools", () => {
		// AIA GBP 1,000 of GBP 1,200; GBP 200 pooled at 18%: WDA GBP 36.
		// Laptops: GBP 1,500 less GBP 200 proceeds, balancing allowance GBP 1,300.
		expect(
			one(
				doc,
				"ShortLifeAssetsExpenditureQualifyingForAnnualInvestmentAllowance",
			),
		).toBe(gbp(1_200));
		expect(one(doc, "ShortLifeAssetsAnnualInvestmentAllowance")).toBe(gbp(1_000));
		expect(
			one(doc, "ShortLifeAssetsExpenditureQualifyingForWritingDownAllowance"),
		).toBe(gbp(200));
		expect(one(doc, "ShortLifeAssetsWritingDownAllowances")).toBe(gbp(36));
		expect(one(doc, "ShortLifeAssetsBalancingAllowances")).toBe(gbp(1_300));
		expect(one(doc, "ShortLifeAssetsTotalAllowances")).toBe(gbp(2_336));
		expect(one(doc, "ShortLifeAssetsWrittenDownValue", "closing")).toBe(gbp(164));
		expect(one(doc, "TotalCapitalAllowances")).toBe(gbp(2_336));
		expect(computation.boxes.b725).toBe(gbp(2_336));
		expect(
			validateComputationsDocument(doc, {
				utr: COMPANY.utr,
				periodEnd: input.period.end,
			}),
		).toEqual([]);
	});
});

describe("computations document for a loss-making period", () => {
	const input: CtInput = {
		period: { start: "2025-01-01", end: "2025-12-31" },
		accountingProfitBeforeTax: gbp(-15_000),
		addBacks: [{ kind: "depreciation", amount: gbp(2_000) }],
		deductions: [{ kind: "profit-on-disposal", amount: gbp(700) }],
		nonTradingIncome: { interest: gbp(3_000) },
		capitalAllowances: {
			additions: [
				{
					id: "laptop",
					kind: "plant-and-machinery",
					date: "2025-03-01",
					cost: gbp(1_500),
					newAndUnused: true,
				},
			],
			disposals: [
				{
					id: "printer",
					date: "2025-02-01",
					proceeds: gbp(700),
					originalCost: gbp(900),
					pool: "main",
				},
			],
		},
		losses: { currentYearClaim: true, broughtForwardPre2017: gbp(4_000) },
		associatedCompanies: 0,
	};
	const computation = computed(input);
	const doc = buildComputationsDocument(input, computation, COMPANY);

	it("tags the loss as a negative accounts figure and a positive adjusted loss", () => {
		expect(one(doc, "ProfitLossPerAccounts")).toBe(gbp(-15_000));
		expect(one(doc, "AdjustedProfitForThePeriod")).toBeUndefined();
		expect(one(doc, "AdjustedLossOfPeriod")).toBe(-computation.tradingResult);
		// A profit on disposal is the credit side of the loss-or-profit-on-sale concept.
		expect(one(doc, "AdjustmentsLossOrProfitOnSale")).toBe(gbp(-700));
		const html = serializeComputationsDocument(doc);
		expect(html).toMatch(/name="ct-comp:ProfitLossPerAccounts"[^>]*sign="-"/);
		expect(html).not.toMatch(/name="ct-comp:AdjustedLossOfPeriod"[^>]*sign="-"/);
		assertWellFormed(html);
	});

	it("splits loss balances by the loss reform dimension", () => {
		const balances = facts(doc).filter(
			(fact) => fact.concept === "BalanceOfLossesBroughtForwardCarriedForward",
		);
		const pre = balances.filter(
			(fact) => fact.context.lossReform === "Pre-lossReform",
		);
		const post = balances.filter(
			(fact) => fact.context.lossReform === "Post-lossReform",
		);
		expect(pre.find((fact) => fact.context.time === "opening")?.value).toEqual({
			kind: "monetary",
			pence: gbp(4_000),
		});
		expect(post.find((fact) => fact.context.time === "closing")?.value).toEqual({
			kind: "monetary",
			pence: computation.losses.carriedForwardPost2017,
		});
		const used = facts(doc).find(
			(fact) => fact.concept === "LossesUsedAgainstTotalProfits",
		);
		expect(used?.value).toEqual({
			kind: "monetary",
			pence: computation.losses.usedCurrentYear,
		});
		expect(validateComputationsDocument(doc)).toEqual([]);
	});
});

describe("local validation", () => {
	const computation = computed(RICH);
	const doc = buildComputationsDocument(RICH, computation, COMPANY);

	it("reports rule 1607 when the UTR or period end differs from the CT600", () => {
		const codes = validateComputationsDocument(doc, {
			utr: "9999999999",
			periodEnd: "2026-03-30",
		});
		expect(codes).toEqual([
			{ code: "1607", concept: "TaxReference" },
			{ code: "1607", concept: "EndOfPeriodCoveredByReturn" },
		]);
	});

	it("reports a missing mandatory item (3312) and an inconsistent duplicate (3314)", () => {
		const [first, ...rest] = doc.tables;
		if (!first) throw new Error("no table");
		const duplicate: Fact = {
			concept: "ProfitLossPerAccounts",
			context: { place: "trade", time: "duration" },
			value: { kind: "monetary", pence: 1 },
		};
		const tampered: ComputationsDocument = {
			...doc,
			header: doc.header.filter(
				(row) =>
					!row.cells.some(
						(cell) =>
							cell.kind === "fact" &&
							cell.fact.concept === "CompanyIsAPartnerInAFirm",
					),
			),
			tables: [
				{
					...first,
					rows: [
						...first.rows,
						{ label: "x", cells: [{ kind: "fact", fact: duplicate }] },
					],
				},
				...rest,
			],
		};
		const codes = validateComputationsDocument(tampered).map(
			(finding) => `${finding.code}:${finding.concept}`,
		);
		expect(codes).toContain("3312:CompanyIsAPartnerInAFirm");
		expect(codes).toContain("3314:ProfitLossPerAccounts");
	});

	it("refuses a computation whose figures do not reconcile with the input", () => {
		const broken: CtComputation = {
			...computation,
			adjustedProfitBeforeCapitalAllowances:
				computation.adjustedProfitBeforeCapitalAllowances + 1,
		};
		expect(() => buildComputationsDocument(RICH, broken, COMPANY)).toThrow();
		expect(() =>
			renderComputationsIxbrl(RICH, computation, { ...COMPANY, utr: "12345" }),
		).toThrow();
	});

	it("escapes markup and non-ASCII characters as numeric references", () => {
		const html = renderComputationsIxbrl(RICH, computation, {
			...COMPANY,
			name: "Caf\u00e9 & Bar <Ltd>",
			tradeName: "\u00a3 trade",
		});
		expect(html).toContain("Caf&#233; &amp; Bar &lt;Ltd&gt;");
		expect(html).toContain(
			"<ct-comp:BusinessNameDomain>&#163; trade</ct-comp:BusinessNameDomain>",
		);
		assertWellFormed(html);
	});
});

/** Well-formed XML, checked with xmllint where it is installed. */
function assertWellFormed(xml: string): void {
	let xmllint: string;
	try {
		xmllint = execFileSync("which", ["xmllint"], { encoding: "utf8" }).trim();
	} catch {
		return;
	}
	const file = join(mkdtempSync(join(tmpdir(), "ct-comp-")), "computation.html");
	writeFileSync(file, xml);
	expect(() =>
		execFileSync(xmllint, ["--noout", "--nonet", file], { stdio: "pipe" }),
	).not.toThrow();
}
