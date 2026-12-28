/**
 * The corporation tax computation for one accounting period of at most 12
 * months, from the accounts to every CT600 box the engine fills.
 */
import { computeCapitalAllowances } from "./capital-allowances.js";
import { dayNumber, endOfMonthsFrom, financialYearOf } from "./dates.js";
import { profitsChain } from "./losses.js";
import { floorPounds, pence, sum } from "./money.js";
import { computePayment } from "./payment.js";
import {
	FINANCIAL_YEAR_RATES,
	LAST_SUPPORTED_FY,
	taxByFinancialYear,
	totalMarginalRelief,
} from "./rates.js";
import { computeS455 } from "./s455.js";
import type {
	CapitalAllowancesResult,
	Ct600Boxes,
	CtInput,
	CtResult,
	OutOfScopeFeature,
	Pence,
	Refusal,
	S455Result,
	TraceEntry,
} from "./types.js";

/** Why each out-of-scope feature is refused: the provisions the engine does not implement. */
export const OUT_OF_SCOPE_CITATIONS: Readonly<Record<OutOfScopeFeature, string>> = {
	"group-relief":
		"CTA 2010 Part 5, Part 5A (group relief, group relief for carried-forward losses)",
	"consortium-relief": "CTA 2010 Part 5 Chapter 2, s132-s134",
	"research-and-development":
		"CTA 2009 Part 13 (merged scheme and ERIS, CTA 2009 s1042A onwards)",
	"patent-box": "CTA 2010 Part 8A",
	"creative-industries":
		"CTA 2009 Parts 15 to 15E, Part 15ZA (AVEC, VGEC, theatre, orchestra, museums)",
	"controlled-foreign-companies": "TIOPA 2010 Part 9A",
	"transfer-pricing-adjustment": "TIOPA 2010 Part 4",
	"overseas-permanent-establishment":
		"CTA 2009 s18A (foreign permanent establishments exemption), s19-s32",
	"double-tax-relief": "TIOPA 2010 Part 2",
	charity: "CTA 2010 Part 11 (CT600E)",
	"investment-company": "CTA 2009 Part 16 (management expenses)",
	"ring-fence-trade":
		"CTA 2010 Part 8 (ring fence trades), s330 supplementary charge",
	bank: "CTA 2010 Part 7A (bank surcharge), FA 2011 Sch 19 (bank levy)",
	"residential-property-developer": "FA 2022 Part 2 (RPDT)",
	"loan-relationships": "CTA 2009 Parts 5 and 6 beyond simple interest receivable",
	"intangible-fixed-assets":
		"CTA 2009 Part 8 beyond a straight amortisation add-back",
	"chargeable-gains": "TCGA 1992 (CT600 boxes 210 to 220)",
	"northern-ireland": "CTA 2010 Part 8B (Northern Ireland rate, CT600G)",
	"tonnage-tax": "FA 2000 Sch 22 (CT600F)",
	"non-uk-resident": "CTA 2009 s5(2), s19 (non-resident companies)",
	"close-investment-holding-company": "CTA 2010 s18N, s34 (no small profits rate)",
	"trade-ceased":
		"CAA 2001 s46(2) general exclusion 1, s65; CTA 2010 s39 (terminal loss relief)",
	"structures-and-buildings-allowance": "CAA 2001 Part 2A",
	"other-capital-allowances":
		"CAA 2001 (allowances other than plant and machinery as modelled here)",
};

const ADD_BACK_CITATIONS: Readonly<Record<string, readonly string[]>> = {
	depreciation: ["CTA 2009 s53", "BIM35030"],
	amortisation: ["CTA 2009 s53", "CTA 2009 s816A"],
	"loss-on-disposal": ["CTA 2009 s53", "CAA 2001 s61"],
	"client-entertaining": ["CTA 2009 s1298", "BIM45020"],
	"fines-and-penalties": ["CTA 2009 s54", "BIM42515"],
	"political-donations": ["CTA 2009 s54", "BIM47405"],
	"charitable-donations": ["CTA 2009 s54", "CTA 2010 s189"],
	"capital-expenditure-expensed": ["CTA 2009 s53"],
	"non-trade-expense": ["CTA 2009 s54"],
};

const DEDUCTION_CITATIONS: Readonly<Record<string, readonly string[]>> = {
	"profit-on-disposal": ["CTA 2009 s53", "CAA 2001 s61"],
	"non-taxable-income": ["CTA 2009 s931B"],
	"interest-receivable": ["CTA 2009 s299", "CTA 2009 s301"],
	"property-income": ["CTA 2009 s209", "CTA 2009 s201"],
};

/** The first day of FY2023, before which the engine computes no period end (CTA 2010 Part 3 small profits rate). */
const EARLIEST_PERIOD_END = "2023-04-01";

/**
 * Computes the corporation tax return for one accounting period.
 *
 * Returns `{ status: "refused" }` with every reason when the input is
 * outside what the engine models; it never computes a partial return. Throws
 * `Ct600InputError` for malformed input (not a date, a fractional amount).
 */
export function computeCorporationTax(input: CtInput): CtResult {
	const refusals: Refusal[] = [];
	const trace: TraceEntry[] = [];
	const { period } = input;
	if (dayNumber(period.end) < dayNumber(period.start)) {
		return {
			status: "refused",
			refusals: [{ code: "invalid-period", citation: "CTA 2009 s9" }],
		};
	}
	if (period.end > endOfMonthsFrom(period.start, 12)) {
		refusals.push({
			code: "period-longer-than-12-months",
			citation: "CTA 2009 s10(1)(a); CTM01510; use splitPeriodOfAccount",
		});
	}
	if (period.end < EARLIEST_PERIOD_END) {
		refusals.push({
			code: "period-ends-before-fy2023",
			citation: "CTA 2010 s18A (FA 2021 Sch 1); CT600 Appendix B v9.0a",
		});
	}
	if (
		financialYearOf(period.end) > LAST_SUPPORTED_FY ||
		!FINANCIAL_YEAR_RATES[financialYearOf(period.start)]
	) {
		refusals.push({
			code: "period-beyond-enacted-rates",
			citation: `Corporation tax is charged by Act for each financial year (CTA 2010 s2); rates are enacted to FY${LAST_SUPPORTED_FY}`,
		});
	}
	for (const feature of new Set(input.outOfScope ?? [])) {
		refusals.push({ code: feature, citation: OUT_OF_SCOPE_CITATIONS[feature] });
	}
	if (!Number.isInteger(input.associatedCompanies) || input.associatedCompanies < 0) {
		refusals.push({
			code: "invalid-period",
			citation: "CTA 2010 s18E",
			detail: { associatedCompanies: input.associatedCompanies },
		});
	}
	if (
		refusals.some(
			(r) =>
				r.code === "period-longer-than-12-months" ||
				r.code === "period-beyond-enacted-rates" ||
				r.code === "period-ends-before-fy2023",
		)
	) {
		return { status: "refused", refusals };
	}

	// Trading profit: accounts profit, adjusted.
	const pbt = pence(input.accountingProfitBeforeTax, "accountingProfitBeforeTax", {
		allowNegative: true,
	});
	trace.push({
		id: "accounts.profitBeforeTax",
		amount: pbt,
		citations: ["CTA 2009 s46 (profits per GAAP)"],
	});
	for (const [i, a] of (input.addBacks ?? []).entries()) {
		trace.push({
			id: `adjustments.addBack.${i}.${a.kind}`,
			amount: pence(a.amount, `addBacks[${i}]`),
			citations: ADD_BACK_CITATIONS[a.kind] ?? [],
		});
	}
	for (const [i, d] of (input.deductions ?? []).entries()) {
		trace.push({
			id: `adjustments.deduction.${i}.${d.kind}`,
			amount: pence(d.amount, `deductions[${i}]`),
			citations: DEDUCTION_CITATIONS[d.kind] ?? [],
		});
	}
	const adjusted =
		pbt +
		sum((input.addBacks ?? []).map((a) => a.amount)) -
		sum((input.deductions ?? []).map((d) => d.amount));
	trace.push({
		id: "trading.adjustedProfit",
		amount: adjusted,
		citations: ["CTA 2009 s35", "CTA 2009 s46"],
		from: ["accounts.profitBeforeTax"],
	});

	const ca: CapitalAllowancesResult = computeCapitalAllowances(
		period,
		input.capitalAllowances,
		refusals,
		trace,
	);
	const tradingResult = adjusted - ca.totalAllowances + ca.totalBalancingCharges;
	trace.push({
		id: "trading.result",
		amount: tradingResult,
		citations: ["CAA 2001 s247", "CTA 2009 s35"],
		from: [
			"trading.adjustedProfit",
			"capitalAllowances.total",
			"capitalAllowances.balancingCharges",
		],
	});

	const interest = pence(
		input.nonTradingIncome?.interest,
		"nonTradingIncome.interest",
	);
	const property = pence(
		input.nonTradingIncome?.propertyBusinessProfit,
		"nonTradingIncome.propertyBusinessProfit",
		{ allowNegative: true },
	);
	if (property < 0) {
		refusals.push({
			code: "property-business-loss",
			citation: "CTA 2010 s62 (UK property business losses)",
		});
	}
	trace.push(
		{
			id: "nonTrading.interest",
			amount: interest,
			citations: ["CTA 2009 s299", "CTA 2009 s301"],
		},
		{
			id: "nonTrading.property",
			amount: Math.max(property, 0),
			citations: ["CTA 2009 s209", "CTA 2009 s210"],
		},
	);
	const qcd = pence(
		input.qualifyingCharitableDonations,
		"qualifyingCharitableDonations",
	);
	const chain = profitsChain(
		{
			period,
			tradingResult,
			interest,
			propertyBusinessProfit: Math.max(property, 0),
			qualifyingCharitableDonations: qcd,
			losses: input.losses,
		},
		refusals,
		trace,
	);

	// Tax for each financial year and marginal relief.
	const fii = floorPounds(pence(input.exemptDistributions, "exemptDistributions"));
	const taxInput = {
		period,
		taxableTotalProfits: chain.b315,
		exemptDistributions: fii,
		associatedCompanies: input.associatedCompanies,
	};
	const financialYears = taxByFinancialYear(taxInput);
	const corporationTax = sum(financialYears.map((f) => f.tax));
	const marginalRelief = totalMarginalRelief(taxInput);
	const netCorporationTax = corporationTax - marginalRelief;
	trace.push(
		{
			id: "tax.augmentedProfits",
			amount: chain.b315 + fii,
			citations: ["CTA 2010 s18L", "CTM03915"],
			from: ["profits.taxableTotal"],
		},
		{
			id: "tax.corporationTax",
			amount: corporationTax,
			citations: financialYears.map(
				(f) => FINANCIAL_YEAR_RATES[f.financialYear]?.citation ?? "",
			),
		},
		{
			id: "tax.marginalRelief",
			amount: marginalRelief,
			citations: [
				"CTA 2010 s18B",
				"CTA 2010 s18D",
				"CTM03925",
				"CTM03955",
				"CT600 Appendix B v9.0a",
			],
		},
		{
			id: "tax.netCorporationTax",
			amount: netCorporationTax,
			citations: ["CTA 2010 s18B"],
			from: ["tax.corporationTax", "tax.marginalRelief"],
		},
	);

	let s455: S455Result | undefined;
	if (input.loansToParticipators && input.loansToParticipators.loans.length > 0) {
		s455 = computeS455(period, input.loansToParticipators, refusals, trace);
	}
	const s455Tax = s455?.taxPayable ?? 0;
	const taxPayable = netCorporationTax + s455Tax;
	trace.push({
		id: "tax.payable",
		amount: taxPayable,
		citations: ["CT600 boxes 510, 525"],
		from: ["tax.netCorporationTax", "s455.taxPayable"],
	});

	const payment = computePayment({
		period,
		augmentedProfits: chain.b315 + fii,
		associatedCompanies: input.associatedCompanies,
		totalLiability: taxPayable,
		largeInPreviousPeriod: Boolean(input.largeInPreviousPeriod),
		periodOfAccountEnd: input.periodOfAccountEnd,
		hasS455: s455Tax > 0,
	});

	if (refusals.length > 0) return { status: "refused", refusals };

	const boxes = buildBoxes(input, chain, financialYears, {
		corporationTax,
		marginalRelief,
		netCorporationTax,
		s455,
		taxPayable,
		fii,
		ca,
		payment,
	});
	return {
		status: "computed",
		period,
		tradingResult,
		adjustedProfitBeforeCapitalAllowances: adjusted,
		totalProfits: chain.b235,
		taxableTotalProfits: chain.b315,
		augmentedProfits: chain.b315 + fii,
		financialYears,
		corporationTax,
		marginalRelief,
		netCorporationTax,
		taxPayable,
		capitalAllowances: ca,
		losses: chain.losses,
		...(s455 ? { loansToParticipators: s455 } : {}),
		payment,
		boxes,
		trace,
	};
}

/** Whole pounds, rounded down, for an allowance or charge box; undefined when nil. */
const box = (amount: Pence): Pence | undefined => {
	const v = floorPounds(amount);
	return v > 0 ? v : undefined;
};

function buildBoxes(
	input: CtInput,
	chain: ReturnType<typeof profitsChain>,
	financialYears: ReturnType<typeof taxByFinancialYear>,
	t: {
		corporationTax: Pence;
		marginalRelief: Pence;
		netCorporationTax: Pence;
		s455: S455Result | undefined;
		taxPayable: Pence;
		fii: Pence;
		ca: CapitalAllowancesResult;
		payment: ReturnType<typeof computePayment>;
	},
): Ct600Boxes {
	const { ca } = t;
	const b: Ct600Boxes = {
		b30: input.period.start,
		b35: input.period.end,
		b315: chain.b315,
		financialYears: [],
		b440: t.netCorporationTax,
		b525: t.taxPayable,
	};
	const set = <K extends keyof Ct600Boxes>(
		key: K,
		value: Ct600Boxes[K] | undefined,
	): void => {
		if (value !== undefined) b[key] = value;
	};
	const turnover = input.turnover;
	if (turnover !== null && turnover !== undefined)
		set("b145", floorPounds(pence(turnover, "turnover")));
	if (chain.b155 > 0) {
		b.b155 = chain.b155;
		if (chain.b160 > 0) b.b160 = chain.b160;
		b.b165 = chain.b165;
	}
	if (chain.b170 > 0) b.b170 = chain.b170;
	if (chain.b190 > 0) b.b190 = chain.b190;
	if (chain.b235 > 0) b.b235 = chain.b235;
	if (chain.b275 > 0) b.b275 = chain.b275;
	if (chain.b280) b.b280 = true;
	if (chain.b285 > 0) b.b285 = chain.b285;
	if (chain.b295 > 0) b.b295 = chain.b295;
	if (chain.b235 > 0) b.b300 = chain.b300;
	if (chain.b305 > 0) b.b305 = chain.b305;
	if (chain.b315 > 0) {
		b.b326 = input.associatedCompanies;
		if (financialYears.some((f) => f.treatment !== "main-rate")) b.b329 = true;
		b.financialYears = financialYears.map((f) => ({
			year: f.financialYear,
			rows: [
				{ profit: f.profits, rateBasisPoints: f.rateBasisPoints, tax: f.tax },
			],
		}));
		b.b430 = t.corporationTax;
	}
	if (t.marginalRelief > 0) b.b435 = t.marginalRelief;
	if (t.netCorporationTax > 0) b.b475 = t.netCorporationTax;
	if (t.s455) {
		b.b480 = t.s455.taxPayable;
		if (t.s455.reliefLaterDue > 0) b.b485 = true;
	}
	if (b.b475 !== undefined || b.b480 !== undefined) b.b510 = t.taxPayable;
	if (t.fii > 0) b.b620 = t.fii;
	if (t.payment.instalments === "large") b.b630 = true;
	if (t.payment.instalments === "very-large") b.b631 = true;

	// Capital allowances (boxes 688 to 775). AIA is reported in box 690 and also
	// inside the pool box of the expenditure it relieved (CT600 Guide boxes 695,
	// 705: "total allowances, including any Annual Investment Allowance
	// claimed, in respect of the ... pool"). A short-life asset is in neither
	// pool: its AIA goes with its pool's allowances to box 725, "other
	// allowances" (the ct-comp total ShortLifeAssetsTotalAllowances includes
	// the AIA likewise).
	const aiaBy = { main: 0, special: 0, single: 0 };
	for (const a of ca.allocations) {
		if (a.toPool === "special-rate") aiaBy.special += a.aia;
		else if (a.toPool === "single-asset") aiaBy.single += a.aia;
		else aiaBy.main += a.aia;
	}
	set("b688", box(ca.fullExpensing));
	set("b689", box(ca.firstYearAllowanceBalancingCharges.fullExpensing));
	set("b690", box(ca.aia));
	set("b693", box(ca.specialRateFya));
	set("b694", box(ca.firstYearAllowanceBalancingCharges.specialRateFya));
	set("b695", box(ca.specialRatePool.allowance + aiaBy.special));
	set("b700", box(ca.specialRatePool.balancingCharge));
	set("b705", box(ca.mainPool.allowance + aiaBy.main));
	set("b710", box(ca.mainPool.balancingCharge));
	// Box 726 (zero-emission cars) is closed to periods starting on or after
	// 1 April 2026 by HMRC's validation although the FYA runs to 31 March 2027
	// (FA 2026 s30): the allowance then goes to box 725 "other allowances".
	const otherAllowances =
		ca.singleAssetPools.reduce((s, p) => s + p.allowance, 0) + aiaBy.single;
	const otherCharges = ca.singleAssetPools.reduce((s, p) => s + p.balancingCharge, 0);
	if (input.period.start >= "2026-04-01") {
		set("b725", box(otherAllowances + ca.zeroEmissionCarFya));
	} else {
		set("b726", box(ca.zeroEmissionCarFya));
		set("b725", box(otherAllowances));
	}
	set("b730", box(otherCharges));

	// Qualifying expenditure (boxes 760 to 775).
	const additions = new Map(
		(input.capitalAllowances?.additions ?? []).map((a) => [a.id, a]),
	);
	let fyaExpenditure = 0;
	let srFyaExpenditure = 0;
	let specialOther = 0;
	let otherPm = 0;
	for (const a of ca.allocations) {
		const cost = additions.get(a.id)?.cost ?? 0;
		if (a.firstYearAllowanceKind === "special-rate-fya") {
			srFyaExpenditure += cost - a.aia;
			fyaExpenditure += cost - a.aia;
			specialOther += a.aia;
		} else if (a.firstYearAllowanceKind) fyaExpenditure += cost;
		else if (a.toPool === "special-rate") specialOther += cost;
		else otherPm += cost;
	}
	set("b760", box(fyaExpenditure));
	set("b770", box(specialOther));
	set("b773", box(srFyaExpenditure));
	set("b775", box(otherPm));
	if (chain.losses.arising > 0) b.b780 = chain.losses.arising;
	if (chain.excessDonations > 0) b.b845 = chain.excessDonations;
	return b;
}
