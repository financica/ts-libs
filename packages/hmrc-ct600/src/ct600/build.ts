/**
 * The CT600 `IRenvelope` (namespace http://www.govtalk.gov.uk/taxation/CT/5)
 * from a computation: the body of the GovTalk submission.
 *
 * Built on the HMRC CT600 V3 (2026) RIM artefacts v1.994 (CT-2014-v1-994.xsd,
 * live in the LTS, TPVS and the Transaction Engine since 6 April 2026). Element
 * order follows the schema's sequences; box numbers are given in comments.
 * The IRmark element is emitted empty in `IRheader`; `withIRmark` or
 * `buildSubmissionRequest` fills it.
 */
import type { CtComputation, Pence } from "../engine/types.js";
import { HmrcCt600Error } from "../errors.js";

export const CT_NAMESPACE = "http://www.govtalk.gov.uk/taxation/CT/5";
/** `Manifest/Contains/Reference/SchemaVersion` for the v1.994 artefacts. */
export const CT_SCHEMA_VERSION = "2025-v1.994";

export interface InlineXbrlAttachment {
	/** The iXBRL (XHTML) document, as text; it is base64-encoded into `EncodedInlineXBRLDocument`. */
	document: string;
	filename: string;
}

export interface Ct600ReturnInput {
	computation: CtComputation;
	company: {
		/** Box 1, as registered at Companies House. */
		name: string;
		/** Box 2. */
		registrationNumber?: string | null | undefined;
		/** Box 3, the ten-digit UTR. */
		utr: string;
		/** Box 4. Default 0: UK trading or professional company. */
		companyType?: number | null | undefined;
	};
	declaration: {
		/** Name of the person making the declaration (2 to 56 characters). */
		name: string;
		/** Their status, for example "Director". */
		status: string;
	};
	/** Box 80A accounts, or the box 90A reason when there are none. */
	accounts: InlineXbrlAttachment | { noAccountsReason: string };
	/** Box 80B computations, or the box 90B reason. */
	computations: InlineXbrlAttachment | { noComputationsReason: string };
	/** `new` (default) or `amended`. */
	returnType?: "new" | "amended" | null | undefined;
	/** Who sends the return (`IRheader/Sender`). Default `Company`. */
	sender?:
		| "Company"
		| "Agent"
		| "Individual"
		| "Bureau"
		| "Partnership"
		| "Trust"
		| "Employer"
		| "Government"
		| "Acting in Capacity"
		| "Other"
		| null
		| undefined;
	/** Box 55: the return contains estimated figures. */
	provisionalFigures?: boolean | null | undefined;
	/** Box 595: tax already paid and not repaid, pence. */
	taxAlreadyPaid?: Pence | null | undefined;
	/** Boxes 616 to 618. */
	exports?: { goods?: boolean; services?: boolean } | null | undefined;
}

const escape = (s: string): string =>
	s
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");

/** A pounds-and-pence amount as the schema writes it, `1234.56`. */
export function formatAmount(p: Pence): string {
	const neg = p < 0;
	const abs = Math.abs(p);
	return `${neg ? "-" : ""}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

const rate = (basisPoints: number): string =>
	`${Math.floor(basisPoints / 100)}.${String(basisPoints % 100).padStart(2, "0")}`;

type Node = string | undefined | false;
const el = (name: string, ...children: Node[]): string => {
	const inner = children.filter((c): c is string => typeof c === "string").join("");
	return inner === "" ? "" : `<${name}>${inner}</${name}>`;
};
const text = (name: string, value: string | undefined): string | undefined =>
	value === undefined ? undefined : `<${name}>${escape(value)}</${name}>`;
const money = (name: string, value: Pence | undefined): string | undefined =>
	value === undefined ? undefined : `<${name}>${formatAmount(value)}</${name}>`;
const yes = (name: string, value: boolean | undefined): string | undefined =>
	value ? `<${name}>yes</${name}>` : undefined;
const chargeAndAllowance = (
	name: string,
	allowance: Pence | undefined,
	charge: Pence | undefined,
): string =>
	el(name, money("BalancingCharges", charge), money("CapitalAllowances", allowance));

/** Base64 of the UTF-8 bytes, without Node's Buffer so the package also runs in browsers. */
function base64(source: string): string {
	const bytes = new TextEncoder().encode(source);
	let binary = "";
	for (let i = 0; i < bytes.length; i += 0x8000)
		binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(binary);
}

export function buildCt600IRenvelope(input: Ct600ReturnInput): string {
	const c = input.computation;
	const b = c.boxes;
	const s455 = c.loansToParticipators;
	if (!/^\d{10}$/.test(input.company.utr))
		throw new HmrcCt600Error(`UTR must be ten digits: ${input.company.utr}`);

	const header = el(
		"IRheader",
		el("Keys", `<Key Type="UTR">${escape(input.company.utr)}</Key>`),
		text("PeriodEnd", c.period.end),
		text("DefaultCurrency", "GBP"),
		el(
			"Manifest",
			el(
				"Contains",
				el(
					"Reference",
					text("Namespace", CT_NAMESPACE),
					text("SchemaVersion", CT_SCHEMA_VERSION),
					text("TopElementName", "CompanyTaxReturn"),
				),
			),
		),
		`<IRmark Type="generic"></IRmark>`,
		text("Sender", input.sender ?? "Company"),
	);

	const fyRows = b.financialYears.map((fy, i) =>
		el(
			i === 0 ? "FinancialYearOne" : "FinancialYearTwo",
			text("Year", String(fy.year)),
			...fy.rows.map((r) =>
				el(
					"Details",
					money("Profit", r.profit),
					text("TaxRate", rate(r.rateBasisPoints)),
					money("Tax", r.tax),
				),
			),
		),
	);
	const tax = el(
		"CompanyTaxCalculation",
		el(
			"Income",
			el(
				"Trading",
				money("Profits", b.b155),
				money("LossesBroughtForward", b.b160),
				money("NetProfits", b.b165),
			),
			money("NonTradingLoanProfitsAndGains", b.b170),
			money("PropertyBusinessIncome", b.b190),
		) || "<Income/>",
		money("ProfitsBeforeOtherDeductions", b.b235),
		el(
			"DeductionsAndReliefs",
			money("TradingLosses", b.b275),
			yes("TradingLossesCarriedBack", b.b280),
			money("TradingLossesCarriedForward", b.b285),
			money("Total", b.b295),
		),
		el(
			"ChargesAndReliefs",
			money("ProfitsBeforeDonationsAndGroupRelief", b.b300),
			money("QualifyingDonations", b.b305),
		),
		money("ChargeableProfits", b.b315),
		el(
			"CorporationTaxChargeable",
			el(
				"AssociatedCompanies",
				text("ThisPeriod", b.b326 === undefined ? undefined : String(b.b326)),
				yes("StartingOrSmallCompaniesRate", b.b329),
			),
			...fyRows,
		),
		money("CorporationTax", b.b430),
		money("MarginalReliefForRingFenceTrades", b.b435),
		money("NetCorporationTaxChargeable", b.b440),
	);

	const outstanding = b.b525 - (input.taxAlreadyPaid ?? 0);
	const calculation = el(
		"CalculationOfTaxOutstandingOrOverpaid",
		money("NetCorporationTaxLiability", b.b475),
		money("LoansToParticipators", b.b480),
		yes("CT600AreliefDue", b.b485),
		money("TaxChargeable", b.b510),
		money("TaxPayable", b.b525),
	);
	const reconciliation = el(
		"TaxReconciliation",
		money("TaxAlreadyPaid", input.taxAlreadyPaid ?? undefined),
		el(
			"TaxOutstandingOrOverpaid",
			outstanding >= 0
				? money("TaxOutstanding", outstanding)
				: money("TaxOverpaid", -outstanding),
		),
		input.exports
			? el(
					"ExporterInformation",
					yes("GoodsExported", input.exports.goods),
					yes("ServicesExported", input.exports.services),
					yes(
						"NeitherGoodsNorServicesExported",
						!input.exports.goods && !input.exports.services,
					),
				)
			: undefined,
	);
	const indicators = el(
		"IndicatorsAndInformation",
		money("FrankedInvestmentIncome", b.b620),
		yes("InstalmentPayments", b.b630),
		yes("VeryLargeQIPs", b.b631),
	);
	const allowances = el(
		"AllowancesAndCharges",
		chargeAndAllowance("FullExpensing", b.b688, b.b689),
		money("AIACapitalAllowancesInc", b.b690),
		chargeAndAllowance("MachineryAndPlantSpecialRateAllowance", b.b693, b.b694),
		chargeAndAllowance("MachineryAndPlantSpecialRatePool", b.b695, b.b700),
		chargeAndAllowance("MachineryAndPlantMainPool", b.b705, b.b710),
		chargeAndAllowance("ZeroEmissionsCars", b.b726, b.b727),
		chargeAndAllowance("Others", b.b725, b.b730),
	);
	const expenditure = el(
		"QualifyingExpenditure",
		money("MachineryAndPlantExpenditure", b.b760),
		money("MachineryAndPlantLongLife", b.b770),
		money("MachineryAndPlantSpecialRateAllowance", b.b773),
		money("OtherMachineryAndPlant", b.b775),
	);
	const losses = el(
		"LossesDeficitsAndExcess",
		el("AmountArising", el("LossesOfTradesUK", money("Arising", b.b780))),
		el("ExcessAmounts", money("QualifyingDonations", b.b845)),
	);
	const declaration = el(
		"Declaration",
		text("AcceptDeclaration", "yes"),
		text("Name", input.declaration.name),
		text("Status", input.declaration.status),
	);

	let ct600a: string | undefined;
	if (s455) {
		const part = (
			name: string,
			rows: typeof s455.reliefEarlier,
			relief: Pence,
		): string | undefined => {
			if (rows.length === 0) return undefined;
			const repaid = rows.reduce((t, r) => t + r.repaid, 0);
			const released = rows.reduce((t, r) => t + r.released, 0);
			return el(
				name,
				...rows.map((r) =>
					el(
						"Loan",
						text("Name", r.participator),
						r.repaid > 0 ? money("AmountRepaid", r.repaid) : undefined,
						r.released > 0
							? money("AmountReleasedOrWrittenOff", r.released)
							: undefined,
						text("Date", r.date),
					),
				),
				repaid > 0 ? money("TotalAmountRepaid", repaid) : undefined,
				released > 0
					? money("TotalAmountReleasedOrWritten", released)
					: undefined,
				money("TotalLoans", repaid + released),
				money("ReliefDue", relief),
			);
		};
		ct600a = el(
			"LoansByCloseCompanies",
			text("BeforeEndPeriod", s455.releasedBeforeEnd ? "yes" : "no"),
			s455.loansOutstandingAtEnd.length > 0
				? el(
						"LoansInformation",
						...s455.loansOutstandingAtEnd.map((l) =>
							el(
								"Loan",
								text("Name", l.participator),
								money("AmountOfLoan", l.amount),
							),
						),
						money("TotalLoans", s455.totalLoans),
						money("TaxChargeable", s455.taxChargeable),
					)
				: undefined,
			part("ReliefEarlierThan", s455.reliefEarlier, s455.reliefEarlierDue),
			part("LoanLaterReliefNow", s455.reliefLater, s455.reliefLaterDue),
			money("TaxPayable", s455.taxPayable),
		);
	}

	const attachment = (name: string, a: InlineXbrlAttachment): string =>
		el(
			name,
			`<Instance><EncodedInlineXBRLDocument Filename="${escape(a.filename)}">${base64(a.document)}</EncodedInlineXBRLDocument></Instance>`,
		);
	const accounts = "document" in input.accounts ? input.accounts : undefined;
	const comps = "document" in input.computations ? input.computations : undefined;
	const attached =
		accounts || comps
			? `<AttachedFiles><XBRLsubmission>${comps ? attachment("Computation", comps) : attachment("Accounts", accounts as InlineXbrlAttachment)}${comps && accounts ? attachment("Accounts", accounts) : ""}</XBRLsubmission></AttachedFiles>`
			: undefined;

	const companyType = input.company.companyType ?? 0;
	const returnInfo = el(
		"ReturnInfoSummary",
		yes("ProvisionalFigures", input.provisionalFigures ?? undefined),
		el(
			"Accounts",
			accounts
				? text("ThisPeriodAccounts", "yes")
				: text(
						"NoAccountsReason",
						(input.accounts as { noAccountsReason: string })
							.noAccountsReason,
					),
		),
		el(
			"Computations",
			comps
				? text("ThisPeriodComputations", "yes")
				: text(
						"NoComputationsReason",
						(input.computations as { noComputationsReason: string })
							.noComputationsReason,
					),
		),
		s455 ? el("SupplementaryPages", yes("CT600A", true)) : undefined,
	);

	const body = [
		el(
			"CompanyInformation",
			text("CompanyName", input.company.name),
			text("RegistrationNumber", input.company.registrationNumber ?? undefined),
			text("Reference", input.company.utr),
			text("CompanyType", String(companyType)),
			el("PeriodCovered", text("From", b.b30), text("To", b.b35)),
		),
		returnInfo,
		el("Turnover", money("Total", b.b145)),
		tax,
		calculation,
		reconciliation,
		indicators,
		allowances,
		expenditure,
		losses,
		declaration,
		ct600a,
		attached,
	].join("");

	return `<IRenvelope xmlns="${CT_NAMESPACE}">${header}<CompanyTaxReturn ReturnType="${input.returnType ?? "new"}">${body}</CompanyTaxReturn></IRenvelope>`;
}
