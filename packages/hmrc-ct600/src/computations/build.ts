/**
 * Builds the tax computation document from the engine's input and output.
 *
 * Layout and tags follow "HMRC Prescription of Computations" (CT computations
 * format version 1.1, November 2025): Section 1 (accounts adjustments, parts 1
 * to 7) and Section 2 (capital allowances: summary, first-year allowances,
 * immediate balancing charges, main pool, special rate pool, single asset
 * pools). HMRC has not prescribed the later sections yet; the losses, tax
 * calculation and loans to participators schedules use the ct-comp concepts
 * that carry the matching CT600 boxes. Null lines are left out and nil lines
 * kept, as the format asks.
 */
import { addDays } from "../engine/dates.js";
import { mulDiv } from "../engine/money.js";
import type {
	AddBackKind,
	AssetAddition,
	CtComputation,
	CtInput,
	DeductionKind,
	IsoDate,
	Pence,
} from "../engine/types.js";
import { HmrcCt600Error } from "../errors.js";
import type {
	Cell,
	ComputationsDocument,
	ContextKey,
	Fact,
	FactValue,
	LossReformMember,
	Row,
	Table,
} from "./model.js";
import type { ConceptName } from "./taxonomy.js";

/** Who the computation is for, and what the engine does not know. */
export interface ComputationsCompany {
	/** Company name as registered at Companies House (CT600 box 1). */
	name: string;
	/** Corporation tax unique taxpayer reference, ten digits (CT600 box 3). */
	utr: string;
	/**
	 * Companies House registration number: the context entity identifier
	 * under the scheme `http://www.companieshouse.gov.uk/` (HMRC Inline XBRL
	 * style guide v2.2 section 5.1), so it is required.
	 */
	companyNumber: string;
	/** Name of the trade, the typed member of the business name dimension. */
	tradeName: string;
	/** The period of account the accounts cover, when it differs from the accounting period. */
	periodOfAccount?: { start: IsoDate; end: IsoDate } | null | undefined;
	/** Product name and version, tagged as document metadata (style guide v2.2 section 5.2). */
	software?: { name: string; version: string } | null | undefined;
}

const SPECIAL_RATE_KINDS = new Set<AssetAddition["kind"]>([
	"integral-feature",
	"long-life-asset",
	"thermal-insulation",
	"solar-panels",
]);

/**
 * Main rate car threshold for expenditure from 1 April 2021: CO2 emissions
 * not exceeding 50 g/km (CAA 2001 s104AA(4) as amended by FA 2021 s37). A
 * car over it is special rate expenditure (s104A(1)(d)).
 */
const MAIN_RATE_CAR_CO2 = 50;

const TRADE: ContextKey = { place: "trade", time: "duration" };
const COMPANY: ContextKey = { place: "company", time: "duration" };
const INFO: ContextKey = { place: "info", time: "closing" };

function money(
	concept: ConceptName,
	context: ContextKey,
	pence: Pence,
	bracketed = false,
): Cell {
	const fact: Fact = { concept, context, value: { kind: "monetary", pence } };
	if (bracketed) fact.bracketed = true;
	return { kind: "fact", fact };
}

function tagged(concept: ConceptName, context: ContextKey, value: FactValue): Cell {
	return { kind: "fact", fact: { concept, context, value } };
}

const amount = (pence: Pence, bracketed = false): Cell =>
	bracketed ? { kind: "amount", pence, bracketed } : { kind: "amount", pence };
const text = (value: string): Cell => ({ kind: "text", text: value });

function sum(values: readonly number[]): number {
	return values.reduce((total, value) => total + value, 0);
}

export function buildComputationsDocument(
	input: CtInput,
	computation: CtComputation,
	company: ComputationsCompany,
): ComputationsDocument {
	if (!/^[0-9]{10}$/.test(company.utr)) {
		throw new HmrcCt600Error(
			"utr must be ten digits (ct-comp taxReferenceItemType)",
		);
	}
	if (
		company.name.trim() === "" ||
		company.tradeName.trim() === "" ||
		company.companyNumber.trim() === ""
	) {
		throw new HmrcCt600Error(
			"company name, trade name and company number must not be empty",
		);
	}
	const period = computation.period;
	const periodOfAccount = company.periodOfAccount ?? {
		start: period.start,
		end: input.periodOfAccountEnd ?? period.end,
	};

	const addBack = (...kinds: AddBackKind[]) =>
		sum(
			(input.addBacks ?? [])
				.filter((item) => kinds.includes(item.kind))
				.map((item) => item.amount),
		);
	const deduction = (...kinds: DeductionKind[]) =>
		sum(
			(input.deductions ?? [])
				.filter((item) => kinds.includes(item.kind))
				.map((item) => item.amount),
		);

	const tables: Table[] = [];

	// -- Section 1: accounts adjustments ------------------------------------
	// Loss and profit on disposal share one concept (AdjustmentsLossOrProfitOnSale,
	// a loss positive), so they are netted into one line: a debit in Part 3 or
	// a credit in Part 2. Two lines would be inconsistent duplicate facts
	// (CT online validation rule 3314).
	const disposalNet = addBack("loss-on-disposal") - deduction("profit-on-disposal");
	const part2: Row[] = [];
	const interest = deduction("interest-receivable");
	if (interest !== 0) {
		part2.push({
			label: "Non-trading loan relationship credit",
			cells: [
				money(
					"AdjustmentsNon-tradingLoanRelationshipCreditsPerAccounts",
					TRADE,
					interest,
				),
			],
		});
	}
	const property = deduction("property-income");
	if (property !== 0) {
		part2.push({
			label: "UK property receipts",
			cells: [money("AdjustmentsPropertyReceiptsPerAccounts", TRADE, property)],
		});
	}
	if (disposalNet < 0) {
		part2.push({
			label: "Tangible fixed asset credit (profit on disposal)",
			cells: [money("AdjustmentsLossOrProfitOnSale", TRADE, disposalNet)],
		});
	}
	const notTaxable = deduction("non-taxable-income");
	if (notTaxable !== 0) {
		part2.push({
			label: "Other income not taxable",
			cells: [money("AdjustmentsOtherIncomeNotTaxable", TRADE, notTaxable)],
		});
	}
	const part2Total = interest + property + notTaxable + Math.max(0, -disposalNet);

	const part3: Row[] = [];
	const part3Line = (label: string, concept: ConceptName, value: Pence) => {
		if (value !== 0) part3.push({ label, cells: [money(concept, TRADE, value)] });
	};
	part3Line(
		"Capital expenditure",
		"AdjustmentsCapitalExpenditure",
		addBack("capital-expenditure-expensed"),
	);
	part3Line(
		"Expenditure not wholly and exclusively for purpose of trade",
		"AdjustmentsOtherExpenditureNotWhollyAndExclusivelyForPurposesOfTradeOrBusiness",
		addBack("non-trade-expense"),
	);
	part3Line("Depreciation", "AdjustmentsDepreciation", addBack("depreciation"));
	part3Line("Amortisation", "AdjustmentsAmortisation", addBack("amortisation"));
	part3Line(
		"Donations",
		"AdjustmentsDonations",
		addBack("political-donations", "charitable-donations"),
	);
	part3Line(
		"Entertaining",
		"AdjustmentsEntertaining",
		addBack("client-entertaining"),
	);
	part3Line(
		"Penalties or fines",
		"AdjustmentsPenaltiesAndFines",
		addBack("fines-and-penalties"),
	);
	if (disposalNet > 0)
		part3Line(
			"Tangible fixed assets debit (loss on disposal)",
			"AdjustmentsLossOrProfitOnSale",
			disposalNet,
		);
	const part3Total =
		sum((input.addBacks ?? []).map((item) => item.amount)) -
		addBack("loss-on-disposal") +
		Math.max(0, disposalNet);

	const revised = input.accountingProfitBeforeTax - part2Total + part3Total;
	if (revised !== computation.adjustedProfitBeforeCapitalAllowances) {
		throw new HmrcCt600Error(
			`adjustments do not reconcile: accounts ${input.accountingProfitBeforeTax} less ${part2Total} plus ${part3Total} is ${revised}, the computation has ${computation.adjustedProfitBeforeCapitalAllowances}`,
		);
	}

	// -- Section 2: capital allowances -------------------------------------
	const ca = computation.capitalAllowances;
	const caInput = input.capitalAllowances;
	const additions = new Map(
		(caInput?.additions ?? []).map((item) => [item.id, item]),
	);
	type PoolKind = "main" | "special" | "single";
	const poolOf = (id: string): PoolKind => {
		const addition = additions.get(id);
		const allocation = ca.allocations.find((item) => item.id === id);
		if (allocation?.toPool === "single-asset" || addition?.shortLifeAsset)
			return "single";
		if (allocation?.toPool === "main") return "main";
		if (allocation?.toPool === "special-rate") return "special";
		if (allocation?.firstYearAllowanceKind === "special-rate-fya") return "special";
		if (allocation?.firstYearAllowanceKind) return "main";
		if (!addition) return "main";
		if (SPECIAL_RATE_KINDS.has(addition.kind)) return "special";
		if (
			addition.kind === "car" &&
			(addition.co2GramsPerKm ?? 0) > MAIN_RATE_CAR_CO2
		)
			return "special";
		return "main";
	};
	const costOf = (id: string) => additions.get(id)?.cost ?? 0;
	const fyaExpenditure = (
		kind: "full-expensing" | "special-rate-fya" | "zero-emission-car-fya",
	) =>
		sum(
			ca.allocations
				.filter((item) => item.firstYearAllowanceKind === kind)
				.map((item) => costOf(item.id) - item.aia),
		);
	const aiaIn = (pool: PoolKind) =>
		sum(
			ca.allocations
				.filter((item) => poolOf(item.id) === pool)
				.map((item) => item.aia),
		);
	const aiaExpenditureIn = (pool: PoolKind) =>
		sum(
			ca.allocations
				.filter((item) => poolOf(item.id) === pool && item.aia > 0)
				.map((item) => costOf(item.id)),
		);

	const feExpenditure = fyaExpenditure("full-expensing");
	const srFyaExpenditure = fyaExpenditure("special-rate-fya");
	const zeExpenditure = fyaExpenditure("zero-emission-car-fya");
	const fyaTotal = ca.fullExpensing + ca.specialRateFya + ca.zeroEmissionCarFya;

	const sla = ca.singleAssetPools;
	const slaBroughtForward = sum(sla.map((pool) => pool.broughtForward));
	const slaCarriedForward = sum(sla.map((pool) => pool.carriedForward));
	// A single asset pool ends with a balancing allowance in the period of
	// its disposal (CAA 2001 s65(1), s86(1)); otherwise the allowance is a WDA.
	const slaBalancingAllowance = sum(
		sla.filter((pool) => pool.status === "final").map((pool) => pool.allowance),
	);
	const slaWda = sum(sla.map((pool) => pool.allowance)) - slaBalancingAllowance;
	const slaBalancingCharges = sum(sla.map((pool) => pool.balancingCharge));
	// The AIA on short-life assets counts in their total, as the main pool's
	// AIA counts in MainPoolTotalAllowances (CAA 2001 s58(4A)).
	const slaAia = aiaIn("single");
	const slaTotal = slaAia + slaWda + slaBalancingAllowance;

	const mainAia = aiaIn("main");
	const specialAia = aiaIn("special");
	const mainTotal =
		mainAia + ca.fullExpensing + ca.zeroEmissionCarFya + ca.mainPool.allowance;
	const specialTotal = specialAia + ca.specialRateFya + ca.specialRatePool.allowance;
	const plantTotal = mainTotal + specialTotal + slaTotal;
	if (plantTotal !== ca.totalAllowances) {
		throw new HmrcCt600Error(
			`capital allowances do not reconcile: pools give ${plantTotal}, the computation has ${ca.totalAllowances}`,
		);
	}
	const balancingCharges =
		ca.mainPool.balancingCharge +
		ca.specialRatePool.balancingCharge +
		slaBalancingCharges +
		ca.firstYearAllowanceBalancingCharges.fullExpensing +
		ca.firstYearAllowanceBalancingCharges.specialRateFya;
	if (balancingCharges !== ca.totalBalancingCharges) {
		throw new HmrcCt600Error(
			`balancing charges do not reconcile: pools give ${balancingCharges}, the computation has ${ca.totalBalancingCharges}`,
		);
	}
	const trading =
		computation.adjustedProfitBeforeCapitalAllowances -
		ca.totalAllowances +
		ca.totalBalancingCharges;
	if (trading !== computation.tradingResult) {
		throw new HmrcCt600Error(
			`trading result does not reconcile: ${trading} against ${computation.tradingResult}`,
		);
	}

	const hasCapitalAllowances =
		ca.totalAllowances !== 0 ||
		ca.totalBalancingCharges !== 0 ||
		ca.mainPool.broughtForward !== 0 ||
		ca.mainPool.carriedForward !== 0 ||
		ca.specialRatePool.broughtForward !== 0 ||
		ca.specialRatePool.carriedForward !== 0 ||
		sla.length > 0 ||
		(caInput?.additions?.length ?? 0) > 0 ||
		(caInput?.disposals?.length ?? 0) > 0;

	// Section 1, Part 1 summary (rendered first) and Parts 2 to 7.
	const adjusted = computation.tradingResult;
	const summary: Row[] = [
		{
			label: "Profit/(loss) before tax per statutory accounts",
			cells: [
				money(
					"ProfitLossPerAccounts",
					TRADE,
					input.accountingProfitBeforeTax,
					input.accountingProfitBeforeTax < 0,
				),
			],
		},
	];
	if (part2.length > 0)
		summary.push({
			label: "Accounting Non-Taxable Income Deducted Total",
			cells: [amount(part2Total, true)],
		});
	if (part3.length > 0)
		summary.push({
			label: "Accounting Disallowable Expenditure Addback Total",
			cells: [amount(part3Total)],
		});
	summary.push({
		label: "Revised Figure Before Tax",
		total: true,
		cells: [
			money(
				"AdjustedProfitOrLossBeforeAccountingPeriodAdjustments",
				TRADE,
				revised,
				revised < 0,
			),
		],
	});
	if (hasCapitalAllowances && ca.totalBalancingCharges !== 0) {
		summary.push({
			label: "Non-accounting Taxable Income Additions Total",
			cells: [amount(ca.totalBalancingCharges)],
		});
	}
	if (hasCapitalAllowances) {
		summary.push({
			label: "Non-accounting Allowable Expenditure Deducted Total",
			cells: [amount(ca.totalAllowances, true)],
		});
	}
	summary.push(
		adjusted >= 0
			? {
					label: "Adjusted Profit",
					total: true,
					cells: [money("AdjustedProfitForThePeriod", TRADE, adjusted)],
				}
			: {
					label: "Adjusted (Loss)",
					total: true,
					cells: [money("AdjustedLossOfPeriod", TRADE, -adjusted, true)],
				},
	);
	tables.push({
		heading: "Section 1: Accounts Adjustments, Part 1 Summary",
		columns: ["", "GBP"],
		rows: [
			{
				label: "Trade",
				cells: [
					tagged("DescriptionOfTrade", TRADE, {
						kind: "string",
						text: company.tradeName,
					}),
				],
			},
			...summary,
		],
	});
	if (part2.length > 0) {
		tables.push({
			heading: "Part 2 Accounting Non-Taxable Income Deducted",
			columns: ["", "GBP"],
			rows: [
				...part2,
				{ label: "Subtotal", total: true, cells: [amount(part2Total)] },
			],
		});
	}
	if (part3.length > 0) {
		tables.push({
			heading: "Part 3 Accounting Disallowable Expenditure Addback",
			columns: ["", "GBP"],
			rows: [
				...part3,
				{ label: "Subtotal", total: true, cells: [amount(part3Total)] },
			],
		});
	}
	if (hasCapitalAllowances) {
		if (ca.totalBalancingCharges !== 0) {
			tables.push({
				heading: "Part 6 Non-Accounting Taxable Income Additions",
				columns: ["", "GBP"],
				rows: [
					{
						label: "Total balancing charges from capital allowances",
						cells: [
							money(
								"TotalBalancingCharges",
								TRADE,
								ca.totalBalancingCharges,
							),
						],
					},
					{
						label: "Subtotal",
						total: true,
						cells: [amount(ca.totalBalancingCharges)],
					},
				],
			});
		}
		tables.push({
			heading: "Part 7 Non-Accounting Allowable Expenditure Deducted",
			columns: ["", "GBP"],
			rows: [
				{
					label: "Total Capital Allowances",
					cells: [money("TotalCapitalAllowances", TRADE, ca.totalAllowances)],
				},
				{ label: "Subtotal", total: true, cells: [amount(ca.totalAllowances)] },
			],
		});
	}

	if (hasCapitalAllowances) {
		const opening: ContextKey = { place: "trade", time: "opening" };
		const closing: ContextKey = { place: "trade", time: "closing" };
		tables.push({
			heading: "Section 2: Capital Allowances, Part 1 Summary",
			columns: ["", "GBP"],
			pageBreak: true,
			rows: [
				{
					label: "Total Plant and Machinery Allowances",
					cells: [amount(plantTotal)],
				},
				{
					label: "Total Capital Allowances",
					total: true,
					cells: [money("TotalCapitalAllowances", TRADE, ca.totalAllowances)],
				},
				{
					label: "Total Plant and Machinery Balancing Charges",
					cells: [amount(ca.totalBalancingCharges)],
				},
				{
					label: "Total Balancing Charges",
					total: true,
					cells: [
						money("TotalBalancingCharges", TRADE, ca.totalBalancingCharges),
					],
				},
			],
		});

		if (fyaTotal !== 0 || feExpenditure + srFyaExpenditure + zeExpenditure !== 0) {
			const rows: Row[] = [];
			if (zeExpenditure !== 0 || ca.zeroEmissionCarFya !== 0) {
				rows.push({
					label: "Zero-emission cars",
					cells: [
						money(
							"MainPoolCarsWithLowCO2EmissionsFirstYearExpenditure",
							TRADE,
							zeExpenditure,
						),
						{ kind: "rate", basisPoints: 10000 },
						money(
							"MainPoolFYAForCarsWithLowCO2Emissions",
							TRADE,
							ca.zeroEmissionCarFya,
						),
						amount(0),
					],
				});
			}
			if (srFyaExpenditure !== 0 || ca.specialRateFya !== 0) {
				rows.push({
					label: "Machinery and plant - 50% special rate FYA",
					cells: [
						money(
							"SpecialRatePoolTotal50PercentFirstYearAllowanceExpenditure",
							TRADE,
							srFyaExpenditure,
						),
						{ kind: "rate", basisPoints: 5000 },
						money(
							"SpecialRatePoolTotal50PercentFirstYearAllowance",
							TRADE,
							ca.specialRateFya,
						),
						amount(ca.specialRateFyaBalanceCarriedForward),
					],
				});
			}
			if (feExpenditure !== 0 || ca.fullExpensing !== 0) {
				rows.push({
					label: "Full expensing",
					cells: [
						money(
							"MainPoolTotalExpenditureQualifyingForFullExpensing",
							TRADE,
							feExpenditure,
						),
						{ kind: "rate", basisPoints: 10000 },
						money(
							"MainPoolTotalFullExpensingAllowance",
							TRADE,
							ca.fullExpensing,
						),
						amount(0),
					],
				});
			}
			rows.push({
				label: "Total expenditure on which FYA claimed",
				total: true,
				cells: [
					money(
						"MainPoolTotalExpenditureQualifyingForFYA",
						TRADE,
						feExpenditure + srFyaExpenditure + zeExpenditure,
					),
					text(""),
					text(""),
					text(""),
				],
			});
			rows.push({
				label: "Total FYA claimed",
				total: true,
				cells: [
					text(""),
					text(""),
					money("MainPoolTotalFirstYearAllowances", TRADE, fyaTotal),
					text(""),
				],
			});
			tables.push({
				heading: "Part 2a First-year Allowances",
				columns: [
					"Type of FYA claimed",
					"Qualifying expenditure GBP",
					"Rate of FYA %",
					"Capital allowances GBP",
					"Balance to be pooled in a subsequent period GBP",
				],
				rows,
			});
		}

		const fyaCharges = ca.firstYearAllowanceBalancingCharges;
		if (fyaCharges.fullExpensing !== 0 || fyaCharges.specialRateFya !== 0) {
			const rows: Row[] = [];
			if (fyaCharges.specialRateFya !== 0) {
				rows.push({
					label: "50% special rate FYA balancing charge",
					cells: [
						money(
							"SpecialRatePoolBalancingChargeInRespectOf50PercentFirstYearAllowance",
							TRADE,
							fyaCharges.specialRateFya,
						),
					],
				});
			}
			if (fyaCharges.fullExpensing !== 0) {
				rows.push({
					label: "Full expensing balancing charge",
					cells: [
						money(
							"MainPoolBalancingChargesInRespectOfFullExpensing",
							TRADE,
							fyaCharges.fullExpensing,
						),
					],
				});
			}
			tables.push({
				heading: "Part 2c Disposals Immediate Balancing Charges",
				columns: ["", "GBP"],
				rows,
			});
		}

		const main = ca.mainPool;
		const mainAiaExpenditure = aiaExpenditureIn("main");
		if (
			main.broughtForward !== 0 ||
			main.additions !== 0 ||
			main.disposals !== 0 ||
			main.carriedForward !== 0 ||
			main.balancingCharge !== 0 ||
			mainAia !== 0 ||
			ca.fullExpensing !== 0 ||
			ca.zeroEmissionCarFya !== 0
		) {
			const rows: Row[] = [
				{
					label: "Unrelieved Qualifying Expenditure brought forward",
					cells: [
						money("MainPoolWrittenDownValue", opening, main.broughtForward),
					],
				},
				{
					label: "Qualifying Expenditure added to the pool",
					cells: [
						money(
							"MainPoolExpenditureQualifyingForWritingDownAllowance",
							TRADE,
							main.additions,
						),
					],
				},
			];
			const transferredIn = sum(
				ca.shortLifeAssetTransfers.map((item) => item.amount),
			);
			if (ca.shortLifeAssetTransfers.length > 0)
				rows.push({
					label: "of which short-life asset pools transferred at the cut-off (CAA 2001 s86(2))",
					cells: [amount(transferredIn)],
				});
			if (mainAiaExpenditure !== 0 || mainAia !== 0) {
				rows.push(
					{
						label: "Additions qualifying for Annual Investment Allowance (AIA)",
						cells: [
							money(
								"MainPoolExpenditureQualifyingForAnnualInvestmentAllowance",
								TRADE,
								mainAiaExpenditure,
							),
						],
					},
					{ label: "AIA limit", cells: [amount(ca.aiaLimit)] },
					{
						label: "AIA claimed",
						cells: [
							money(
								"MainPoolAnnualInvestmentAllowance",
								TRADE,
								mainAia,
								true,
							),
						],
					},
				);
			}
			rows.push(
				{
					label: "Total disposal receipts (TDR)",
					cells: [
						money(
							"MainPoolTotalDisposalReceipts",
							TRADE,
							main.disposals,
							true,
						),
					],
				},
				{
					label: "WDA claimed",
					cells: [
						money(
							"MainPoolWritingDownAllowances",
							TRADE,
							main.allowance,
							true,
						),
					],
				},
			);
			if (main.balancingCharge !== 0)
				rows.push({
					label: "Balancing charge",
					cells: [
						money("MainPoolBalancingCharges", TRADE, main.balancingCharge),
					],
				});
			rows.push(
				{
					label: "Unrelieved Qualifying Expenditure carried forward",
					total: true,
					cells: [
						money("MainPoolWrittenDownValue", closing, main.carriedForward),
					],
				},
				{
					label: "Total of FYA and WDA claimed in respect of the main pool",
					cells: [
						money(
							"MainPoolTotalFYAAndWDA",
							TRADE,
							ca.fullExpensing + ca.zeroEmissionCarFya + main.allowance,
						),
					],
				},
				{
					label: "Total capital allowances in respect of the main pool",
					total: true,
					cells: [money("MainPoolTotalAllowances", TRADE, mainTotal)],
				},
			);
			tables.push({ heading: "Part 2d Main pool", columns: ["", "GBP"], rows });
		}

		const special = ca.specialRatePool;
		const specialCost = (pick: (item: AssetAddition) => boolean) =>
			sum(
				[...additions.values()]
					.filter((item) => poolOf(item.id) === "special" && pick(item))
					.map((item) => item.cost),
			);
		const thermal = specialCost((item) => item.kind === "thermal-insulation");
		const integral = specialCost((item) => item.kind === "integral-feature");
		const longLife = specialCost((item) => item.kind === "long-life-asset");
		const cars = specialCost((item) => item.kind === "car");
		const solar = specialCost((item) => item.kind === "solar-panels");
		const specialExpenditure = thermal + integral + longLife + cars + solar;
		const specialAiaExpenditure = aiaExpenditureIn("special");
		if (
			special.broughtForward !== 0 ||
			special.additions !== 0 ||
			special.disposals !== 0 ||
			special.carriedForward !== 0 ||
			special.balancingCharge !== 0 ||
			specialExpenditure !== 0
		) {
			const rows: Row[] = [
				{
					label: "Unrelieved Qualifying Expenditure brought forward",
					cells: [
						money(
							"SpecialRatePoolWrittenDownValue",
							opening,
							special.broughtForward,
						),
					],
				},
			];
			const line = (label: string, concept: ConceptName, value: Pence) => {
				if (value !== 0)
					rows.push({ label, cells: [money(concept, TRADE, value)] });
			};
			line(
				"Special rate expenditure on thermal insulation",
				"SpecialRatePoolThermalInsulationExpenditure",
				thermal,
			);
			line(
				"Special rate expenditure on integral features",
				"SpecialRatePoolIntegralFeaturesExpenditure",
				integral,
			);
			line(
				"Special rate expenditure on long-life assets",
				"SpecialRatePoolLongLifeAssetExpenditure",
				longLife,
			);
			line(
				"Special rate expenditure on a car that is not a main rate car",
				"SpecialRatePoolExpenditureOnACarThatIsNotAMainRateCar",
				cars,
			);
			line(
				"Special rate expenditure on solar panels",
				"SpecialRatePoolExpenditureOnTheProvisionOfSolarPanels",
				solar,
			);
			if (specialExpenditure !== 0) {
				rows.push({
					label: "Total special rate expenditure",
					total: true,
					cells: [
						money(
							"SpecialRatePoolTotalSpecialRateExpenditure",
							TRADE,
							specialExpenditure,
						),
					],
				});
			}
			rows.push({
				label: "Amount allocated to the pool",
				cells: [amount(special.additions)],
			});
			if (specialAiaExpenditure !== 0 || specialAia !== 0) {
				rows.push(
					{
						label: "Additions qualifying for AIA",
						cells: [
							money(
								"SpecialRatePoolExpenditureQualifyingForAnnualInvestmentAllowance",
								TRADE,
								specialAiaExpenditure,
							),
						],
					},
					{
						label: "AIA claimed",
						cells: [
							money(
								"SpecialRatePoolAnnualInvestmentAllowance",
								TRADE,
								specialAia,
								true,
							),
						],
					},
				);
			}
			rows.push(
				{
					label: "Total disposal receipts (TDR)",
					cells: [
						money(
							"SpecialRatePoolTotalDisposalReceipts",
							TRADE,
							special.disposals,
							true,
						),
					],
				},
				{
					label: "WDA claimed",
					cells: [
						money(
							"SpecialRatePoolWritingDownAllowance",
							TRADE,
							special.allowance,
							true,
						),
					],
				},
			);
			if (special.balancingCharge !== 0)
				rows.push({
					label: "Balancing charge",
					cells: [
						money(
							"SpecialRatePoolBalancingCharge",
							TRADE,
							special.balancingCharge,
						),
					],
				});
			rows.push(
				{
					label: "Unrelieved Qualifying Expenditure carried forward",
					total: true,
					cells: [
						money(
							"SpecialRatePoolWrittenDownValue",
							closing,
							special.carriedForward,
						),
					],
				},
				{
					label: "Total of FYA and WDA claimed in respect of the special rate pool",
					cells: [amount(ca.specialRateFya + special.allowance)],
				},
				{
					label: "Total capital allowances in respect of the special rate pool",
					total: true,
					cells: [
						money("SpecialRatePoolTotalAllowances", TRADE, specialTotal),
					],
				},
			);
			tables.push({
				heading: "Part 2e Special Rate pool",
				columns: ["", "GBP"],
				rows,
			});
		}

		if (sla.length > 0) {
			// Per-pool figures are shown untagged: each pool would need its own
			// dimension member, and ct-comp tags the totals with the same concepts.
			const rows: Row[] = sla.map((pool) => ({
				label: `Short-life asset pool ${pool.id}`,
				cells: [
					amount(pool.broughtForward),
					amount(pool.additions),
					amount(pool.disposals),
					amount(pool.allowance),
					amount(pool.balancingCharge),
					amount(pool.carriedForward),
				],
			}));
			tables.push({
				heading: "Part 2f Single Asset Pools - Short-Life Asset Pools",
				columns: [
					"",
					"b/f GBP",
					"Additions GBP",
					"Disposal receipts GBP",
					"Allowance GBP",
					"Balancing charge GBP",
					"c/f GBP",
				],
				rows,
			});
			tables.push({
				heading: "Short-life asset pools: totals",
				columns: ["", "GBP"],
				rows: [
					{
						label: "Unrelieved Qualifying Expenditure b/f",
						cells: [
							money(
								"ShortLifeAssetsWrittenDownValue",
								opening,
								slaBroughtForward,
							),
						],
					},
					{
						label: "Total qualifying expenditure added to pool",
						cells: [
							money(
								"ShortLifeAssetsExpenditureQualifyingForWritingDownAllowance",
								TRADE,
								sum(sla.map((pool) => pool.additions)),
							),
						],
					},
					...(slaAia !== 0
						? [
								{
									label: "Additions qualifying for Annual Investment Allowance (AIA)",
									cells: [
										money(
											"ShortLifeAssetsExpenditureQualifyingForAnnualInvestmentAllowance",
											TRADE,
											aiaExpenditureIn("single"),
										),
									],
								},
								{
									label: "AIA claimed",
									cells: [
										money(
											"ShortLifeAssetsAnnualInvestmentAllowance",
											TRADE,
											slaAia,
											true,
										),
									],
								},
							]
						: []),
					{
						label: "Total disposal receipts",
						cells: [
							money(
								"ShortLifeAssetsTotalDisposalReceipts",
								TRADE,
								sum(sla.map((pool) => pool.disposals)),
							),
						],
					},
					{
						label: "Total WDA claimed",
						cells: [
							money(
								"ShortLifeAssetsWritingDownAllowances",
								TRADE,
								slaWda,
							),
						],
					},
					{
						label: "Total balancing allowances",
						cells: [
							money(
								"ShortLifeAssetsBalancingAllowances",
								TRADE,
								slaBalancingAllowance,
							),
						],
					},
					{
						label: "Total capital allowances in respect of short-life assets",
						total: true,
						cells: [
							money("ShortLifeAssetsTotalAllowances", TRADE, slaTotal),
						],
					},
					{
						label: "Total balancing charges",
						cells: [
							money(
								"ShortLifeAssetsTotalBalancingCharges",
								TRADE,
								slaBalancingCharges,
							),
						],
					},
					{
						label: "Unrelieved Qualifying Expenditure c/f",
						total: true,
						cells: [
							money(
								"ShortLifeAssetsWrittenDownValue",
								closing,
								slaCarriedForward,
							),
						],
					},
					{
						label: "Number of single asset pools",
						cells: [
							tagged("ShortLifeAssetsNumberOfSingleAssetPools", TRADE, {
								kind: "integer",
								value: sla.length,
							}),
						],
					},
				],
			});
		}
	}

	// -- Trading losses ----------------------------------------------------
	const losses = computation.losses;
	const lossIn = input.losses;
	const broughtForwardPre = lossIn?.broughtForwardPre2017 ?? 0;
	const broughtForwardPost = lossIn?.broughtForwardPost2017 ?? 0;
	if (
		broughtForwardPre !== 0 ||
		broughtForwardPost !== 0 ||
		losses.arising !== 0 ||
		losses.carriedForwardPre2017 !== 0 ||
		losses.carriedForwardPost2017 !== 0
	) {
		const rows: Row[] = [];
		if (broughtForwardPre !== 0 || losses.carriedForwardPre2017 !== 0) {
			rows.push(
				{
					label: "Losses arising before 1 April 2017 brought forward (CTA 2010 s45)",
					cells: [
						money(
							"BalanceOfLossesBroughtForwardCarriedForward",
							pre("opening"),
							broughtForwardPre,
						),
					],
				},
				{
					label: "Set against trading profits of the trade (CTA 2010 s45)",
					cells: [
						money(
							"LossesUsedAgainstTradingProfits",
							pre("duration"),
							losses.usedPre2017,
							true,
						),
					],
				},
				{
					label: "Losses arising before 1 April 2017 carried forward",
					total: true,
					cells: [
						money(
							"BalanceOfLossesBroughtForwardCarriedForward",
							pre("closing"),
							losses.carriedForwardPre2017,
						),
					],
				},
			);
		}
		if (
			broughtForwardPost !== 0 ||
			losses.arising !== 0 ||
			losses.carriedForwardPost2017 !== 0
		) {
			rows.push({
				label: "Losses arising after 31 March 2017 brought forward (CTA 2010 s45A)",
				cells: [
					money(
						"BalanceOfLossesBroughtForwardCarriedForward",
						post("opening"),
						broughtForwardPost,
					),
				],
			});
			if (losses.arising !== 0)
				rows.push({
					label: "Trading loss of this period",
					cells: [amount(losses.arising)],
				});
			if (losses.usedPost2017 !== 0 || losses.usedCurrentYear !== 0) {
				if (losses.usedPost2017 !== 0 && losses.usedCurrentYear !== 0) {
					rows.push(
						{
							label: "Brought forward losses set against total profits (CTA 2010 s45A)",
							cells: [amount(losses.usedPost2017, true)],
						},
						{
							label: "Loss of this period set against total profits (CTA 2010 s37(3)(a))",
							cells: [amount(losses.usedCurrentYear, true)],
						},
					);
				}
				rows.push({
					label:
						losses.usedCurrentYear === 0
							? "Set against total profits (CTA 2010 s45A)"
							: losses.usedPost2017 === 0
								? "Set against total profits of this period (CTA 2010 s37(3)(a))"
								: "Total set against total profits",
					cells: [
						money(
							"LossesUsedAgainstTotalProfits",
							post("duration"),
							losses.usedPost2017 + losses.usedCurrentYear,
							true,
						),
					],
				});
			}
			if (losses.carriedBack !== 0) {
				rows.push({
					label: "Carried back to the previous 12 months (CTA 2010 s37(3)(b))",
					cells: [
						money(
							"LossesCarriedBack",
							post("duration"),
							losses.carriedBack,
							true,
						),
					],
				});
			}
			rows.push({
				label: "Losses arising after 31 March 2017 carried forward",
				total: true,
				cells: [
					money(
						"BalanceOfLossesBroughtForwardCarriedForward",
						post("closing"),
						losses.carriedForwardPost2017,
					),
				],
			});
		}
		tables.push({
			heading: "Trading losses",
			columns: ["", "GBP"],
			pageBreak: true,
			rows,
		});
	}

	// -- Tax calculation (CT600 boxes) ---------------------------------------
	const boxes = computation.boxes;
	const calc: Row[] = [];
	const boxLine = (
		label: string,
		concept: ConceptName | null,
		value: Pence | undefined,
		bracketed = false,
		total = false,
	) => {
		if (value === undefined) return;
		const cell = concept
			? money(concept, COMPANY, value, bracketed)
			: amount(value, bracketed);
		calc.push(total ? { label, total, cells: [cell] } : { label, cells: [cell] });
	};
	boxLine("Trading profits (box 155)", null, boxes.b155);
	boxLine(
		"Trading losses brought forward set against trading profits (box 160)",
		"TradingLossesBroughtForwardSetAgainstTradingProfits",
		boxes.b160,
		true,
	);
	boxLine("Net trading profits (box 165)", "NetTradingProfits", boxes.b165);
	boxLine(
		"Non-trading loan relationship profits (box 170)",
		"ProfitsAndGainsFromNon-tradingLoanRelationships",
		boxes.b170,
	);
	boxLine(
		"Income from a UK property business (box 190)",
		"IncomeFromAPropertyBusiness",
		boxes.b190,
	);
	boxLine(
		"Profits before other deductions and reliefs (box 235)",
		"ProfitsBeforeOtherDeductionsAndReliefs",
		boxes.b235,
		false,
		true,
	);
	boxLine(
		"Trading losses of this or a later accounting period (box 275)",
		"TradingLossesOfThisOrLaterAP",
		boxes.b275,
		true,
	);
	boxLine(
		"Trading losses carried forward claimed against total profits (box 285)",
		"TradingLossesBroughtForwardSetAgainstTotalProfits",
		boxes.b285,
		true,
	);
	boxLine(
		"Total deductions and reliefs (box 295)",
		"TotalDeductionsAndReliefs",
		boxes.b295,
		true,
	);
	boxLine(
		"Profits before qualifying donations and group relief (box 300)",
		"ProfitsBeforeChargesAndGroupRelief",
		boxes.b300,
		false,
		true,
	);
	boxLine(
		"Qualifying charitable donations (box 305)",
		"QualifyingDonations",
		boxes.b305,
		true,
	);
	boxLine(
		"Profits chargeable to corporation tax (box 315)",
		"TotalProfitsChargeableToCorporationTax",
		boxes.b315,
		false,
		true,
	);
	if (boxes.b620 !== undefined && boxes.b620 !== 0) {
		boxLine(
			"Exempt distributions from non-group companies (box 620)",
			"ExemptABGHDistributions",
			boxes.b620,
		);
		calc.push({
			label: "Augmented profits (CTA 2010 s18L)",
			cells: [amount(computation.augmentedProfits)],
		});
	}
	if (boxes.b326 !== undefined) {
		calc.push({
			label: "Number of associated companies (box 326)",
			cells: [
				tagged("NumberOfAssociatedCompaniesInThisPeriod", COMPANY, {
					kind: "integer",
					value: boxes.b326,
				}),
			],
		});
	}
	tables.push({
		heading: "Corporation tax computation",
		columns: ["", "GBP"],
		pageBreak: true,
		rows: calc,
	});

	const yearRows: Row[] = [];
	const RATE_WORDS = ["First", "Second", "Third"] as const;
	boxes.financialYears.forEach((year, index) => {
		if (index > 1)
			throw new HmrcCt600Error(
				"an accounting period spans at most two financial years",
			);
		const fy = index === 0 ? "FY1" : "FY2";
		yearRows.push({
			label: `Financial year ${index + 1}`,
			cells: [
				tagged(
					index === 0
						? "FinancialYear1CoveredByTheReturn"
						: "FinancialYear2CoveredByTheReturn",
					COMPANY,
					{ kind: "gYear", year: year.year },
				),
				text(""),
				text(""),
			],
		});
		year.rows.forEach((row, position) => {
			const word = RATE_WORDS[position];
			if (!word)
				throw new HmrcCt600Error(
					"a financial year has at most three rate rows (CT600 boxes 335 to 345)",
				);
			yearRows.push({
				label: `Profit at ${word.toLowerCase()} rate`,
				cells: [
					money(
						`${fy}AmountOfProfitChargeableAt${word}Rate` as ConceptName,
						COMPANY,
						row.profit,
					),
					tagged(`${fy}${word}RateOfTax` as ConceptName, COMPANY, {
						kind: "rate",
						basisPoints: row.rateBasisPoints,
					}),
					money(`${fy}TaxAt${word}Rate` as ConceptName, COMPANY, row.tax),
				],
			});
		});
	});
	const marginalReliefNote = computation.financialYears
		.filter((part) => part.marginalRelief !== 0)
		.map(
			(part) =>
				`FY${part.financialYear}: 3/200 x (upper limit ${pounds(part.upperLimit)} - augmented profits ${pounds(part.augmentedProfits)}) x profits ${pounds(part.profits)} / augmented profits ${pounds(part.augmentedProfits)} = ${pounds(part.marginalRelief)}`,
		)
		.join("; ");
	const taxRows: Row[] = [];
	if (boxes.b430 !== undefined)
		taxRows.push({
			label: "Corporation tax (box 430)",
			cells: [text(""), text(""), amount(boxes.b430)],
		});
	if (boxes.b435 !== undefined && boxes.b435 !== 0) {
		taxRows.push({
			label: "Marginal relief (box 435, CTA 2010 s18B)",
			cells: [text(""), text(""), amount(boxes.b435, true)],
		});
		taxRows.push({
			label: "Marginal relief calculation",
			cells: [
				tagged("TextNote", COMPANY, {
					kind: "string",
					text: marginalReliefNote,
				}),
				text(""),
				text(""),
			],
		});
	}
	taxRows.push({
		label: "Corporation tax chargeable (box 440)",
		total: true,
		cells: [
			text(""),
			text(""),
			money("CorporationTaxChargeable", COMPANY, boxes.b440),
		],
	});
	if (boxes.b475 !== undefined)
		taxRows.push({
			label: "Net corporation tax liability (box 475)",
			cells: [
				text(""),
				text(""),
				money("NetCorporationTaxPayable", COMPANY, boxes.b475),
			],
		});
	if (boxes.b480 !== undefined)
		taxRows.push({
			label: "Tax payable on loans to participators (box 480)",
			cells: [
				text(""),
				text(""),
				money("TaxPayableOnLoansToParticipators", COMPANY, boxes.b480),
			],
		});
	if (boxes.b510 !== undefined)
		taxRows.push({
			label: "Tax chargeable (box 510)",
			cells: [text(""), text(""), money("TaxChargeable", COMPANY, boxes.b510)],
		});
	taxRows.push({
		label: "Tax payable (box 525)",
		total: true,
		cells: [text(""), text(""), money("TaxPayable", COMPANY, boxes.b525)],
	});
	tables.push({
		heading: "Corporation tax chargeable",
		columns: ["", "Profit GBP", "Rate %", "Tax GBP"],
		rows: [...yearRows, ...taxRows],
	});

	// -- Loans to participators (CT600A) ------------------------------------
	const s455 = computation.loansToParticipators;
	if (
		s455 &&
		(s455.loansOutstandingAtEnd.length > 0 || s455.reliefLater.length > 0)
	) {
		const names = [
			...new Set([
				...s455.loansOutstandingAtEnd.map((loan) => loan.participator),
				...s455.reliefEarlier.map((loan) => loan.participator),
			]),
		];
		const rows: Row[] = [];
		for (const name of names) {
			const ctx: ContextKey = {
				place: "participator",
				time: "duration",
				participator: name,
			};
			const outstanding = sum(
				s455.loansOutstandingAtEnd
					.filter((loan) => loan.participator === name)
					.map((loan) => loan.amount),
			);
			const earlier = s455.reliefEarlier.filter(
				(loan) => loan.participator === name,
			);
			const repaid = sum(earlier.map((loan) => loan.repaid));
			const released = sum(earlier.map((loan) => loan.released));
			const taxable = outstanding - repaid - released;
			rows.push({
				label: "Participator",
				cells: [
					tagged("NameOfParticipator", ctx, { kind: "string", text: name }),
				],
			});
			rows.push({
				label: "Loans made in the period and outstanding at its end",
				cells: [money("LoansMadeAndOutstanding", ctx, outstanding)],
			});
			if (repaid !== 0)
				rows.push({
					label: "Repaid within nine months of the period end (CTA 2010 s458)",
					cells: [
						money(
							"CurrentPeriodLoansRepaidWithin9Months",
							ctx,
							repaid,
							true,
						),
					],
				});
			if (released !== 0)
				rows.push({
					label: "Released or written off within nine months of the period end",
					cells: [
						money(
							"CurrentPeriodLoansReleasedOrWrittenOffWithin9Months",
							ctx,
							released,
							true,
						),
					],
				});
			if (repaid + released !== 0)
				rows.push({
					label: "Total repaid or released within nine months",
					cells: [
						money(
							"TotalRepaidOrReleasedWithin9Months",
							ctx,
							repaid + released,
							true,
						),
					],
				});
			rows.push({
				label: "Amount chargeable (CTA 2010 s455)",
				total: true,
				cells: [money("LoanToParticipatorAmountTaxable", ctx, taxable)],
			});
			rows.push({
				label: "Rate of tax",
				cells: [
					tagged("LoanToParticipatorTaxRate", ctx, {
						kind: "rate",
						basisPoints: S455_RATE_BASIS_POINTS,
					}),
				],
			});
			rows.push({
				label: "Tax on the loans",
				total: true,
				cells: [
					money(
						"LoanToParticipatorTaxPayable",
						ctx,
						mulDiv(taxable, S455_RATE_BASIS_POINTS, 10000, "half-up"),
					),
				],
			});
		}
		for (const later of s455.reliefLater) {
			rows.push({
				label: `Earlier period loan to ${later.participator} repaid or released on ${ukDate(later.date)} (CTA 2010 s458)`,
				cells: [amount(later.repaid + later.released)],
			});
		}
		if (s455.reliefLaterDue !== 0) {
			rows.push({
				label: "Relief due now for earlier period loans",
				cells: [amount(s455.reliefLaterDue, true)],
			});
		}
		rows.push({
			label: "Tax payable on loans to participators (box 480)",
			total: true,
			cells: [
				money("TaxPayableOnLoansToParticipators", COMPANY, s455.taxPayable),
			],
		});
		tables.push({
			heading: "Loans to participators (CT600A)",
			columns: ["", "GBP"],
			pageBreak: true,
			rows,
		});
	}

	const header: Row[] = [
		{
			label: "Company name",
			cells: [
				tagged("CompanyName", INFO, { kind: "string", text: company.name }),
			],
		},
		{ label: "Company registration number", cells: [text(company.companyNumber)] },
		{
			label: "Unique taxpayer reference",
			cells: [
				tagged("TaxReference", INFO, { kind: "string", text: company.utr }),
			],
		},
		{
			label: "Period of account",
			cells: [
				tagged("PeriodOfAccountStartDate", INFO, {
					kind: "date",
					date: periodOfAccount.start,
				}),
				text("to"),
				tagged("PeriodOfAccountEndDate", INFO, {
					kind: "date",
					date: periodOfAccount.end,
				}),
			],
		},
		{
			label: "Period covered by the return",
			cells: [
				tagged("StartOfPeriodCoveredByReturn", INFO, {
					kind: "date",
					date: period.start,
				}),
				text("to"),
				tagged("EndOfPeriodCoveredByReturn", INFO, {
					kind: "date",
					date: period.end,
				}),
			],
		},
		{
			label: "Company is a partner in a firm",
			cells: [
				tagged("CompanyIsAPartnerInAFirm", COMPANY, {
					kind: "boolean",
					value: false,
				}),
			],
		},
		{ label: "Currency", cells: [text("GBP")] },
	];
	const hidden: Fact[] = company.software
		? [
				{
					concept: "NameOfProductionSoftware",
					context: INFO,
					value: { kind: "string", text: company.software.name },
				},
				{
					concept: "VersionOfProductionSoftware",
					context: INFO,
					value: { kind: "string", text: company.software.version },
				},
			]
		: [];

	return {
		title: `${company.name} - Computation`,
		companyName: company.name,
		companyNumber: company.companyNumber,
		tradeName: company.tradeName,
		period: { start: period.start, end: period.end },
		periodOfAccount,
		hidden,
		header,
		tables,
	};
}

/**
 * s455 rate, the dividend upper rate, for loans made on or after 6 April 2022
 * (CTA 2010 s455(3), CTM61505). The engine refuses loans whose rate it cannot
 * tell, and loans made in the period itself always fall after that date.
 */
const S455_RATE_BASIS_POINTS = 3375;

const pre = (time: ContextKey["time"]): ContextKey =>
	reformContext(time, "Pre-lossReform");
const post = (time: ContextKey["time"]): ContextKey =>
	reformContext(time, "Post-lossReform");

function reformContext(time: ContextKey["time"], member: LossReformMember): ContextKey {
	return { place: "trade", time, lossReform: member };
}

/** DD/MM/YYYY, the date format the computations format asks for. */
export function ukDate(date: IsoDate): string {
	const [year, month, day] = date.split("-");
	return `${day}/${month}/${year}`;
}

/** Pence as pounds with two decimals and thousands separators, never negative. */
export function pounds(pence: Pence): string {
	const abs = Math.abs(pence);
	const whole = String(Math.trunc(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
	const fraction = String(abs % 100).padStart(2, "0");
	return `${whole}.${fraction}`;
}

/** The instant before the period starts, where brought-forward balances sit (CT XBRL technical pack 2.0 section 4.2). */
export function openingInstant(start: IsoDate): IsoDate {
	return addDays(start, -1);
}
