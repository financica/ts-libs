import { HmrcApiError, HmrcError } from "./errors.js";
import {
	type AccessTokenSource,
	ACCEPT_V1,
	apiBaseUrl,
	type HttpOptions,
	isRecord,
	type Json,
	resolveToken,
	send,
	ShapeReader,
} from "./http.js";
import type {
	FinancialDocument,
	LatePaymentPenaltyDetail,
	LateSubmissionPenaltyDetail,
	PenaltyAppeal,
	SubmittedVatReturn,
	VatFinancialDetails,
	VatInformation,
	VatLiability,
	VatObligation,
	VatPayment,
	VatPenalties,
	VatSubmissionReceipt,
} from "./types.js";
import { vatReturnRequestBody, type VatReturnSubmission } from "./vat-return.js";

/** Fraud prevention headers, or a function that builds them for this call. */
export type FraudHeadersSource =
	| Record<string, string>
	| (() => Record<string, string> | Promise<Record<string, string>>);

export interface HmrcVatClientOptions extends HttpOptions {
	/** The user's access token (`read:vat`, and `write:vat` to submit). */
	accessToken: AccessTokenSource;
	/**
	 * The fraud prevention headers sent on every call
	 * (`buildWebAppViaServerHeaders`). HMRC requires them by law on every VAT
	 * (MTD) endpoint.
	 */
	fraudPreventionHeaders: FraudHeadersSource;
}

export interface CallOptions {
	/** Sandbox only: HMRC's `Gov-Test-Scenario` simulation. */
	testScenario?: string | null | undefined;
}

export interface ObligationsQuery {
	/** `YYYY-MM-DD`; required unless `status` is `O`. */
	from?: string | null | undefined;
	to?: string | null | undefined;
	/** `O` open, `F` fulfilled; leave out for both. */
	status?: "O" | "F" | null | undefined;
}

export interface DateRange {
	/** `YYYY-MM-DD`, 2017-12-01 at the earliest. */
	from: string;
	/** `YYYY-MM-DD`, today at the latest. */
	to: string;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** HMRC's VRN: nine digits (VAT (MTD) 1.0 path parameter). */
const VRN = /^\d{9}$/;

const enumOf = <T extends string>(
	values: readonly T[],
	value: unknown,
): T | undefined => values.find((v) => v === value);

/**
 * A client for HMRC's VAT (MTD) API 1.0
 * (https://developer.service.hmrc.gov.uk/api-documentation/docs/api/service/vat-api/1.0),
 * for one user's access token. Every monetary amount in and out is integer
 * pence.
 */
export class HmrcVatClient {
	readonly #options: HmrcVatClientOptions;

	constructor(options: HmrcVatClientOptions) {
		this.#options = options;
	}

	async #call(
		method: "GET" | "POST",
		vrn: string,
		path: string,
		call: CallOptions,
		body?: string,
	) {
		if (!VRN.test(vrn)) throw new HmrcError(`Not a nine-digit VRN: ${vrn}`);
		const fraud = this.#options.fraudPreventionHeaders;
		const headers: Record<string, string> = {
			...(typeof fraud === "function" ? await fraud() : fraud),
			Accept: ACCEPT_V1,
			Authorization: `Bearer ${await resolveToken(this.#options.accessToken)}`,
		};
		if (body !== undefined) headers["Content-Type"] = "application/json";
		if (call.testScenario) headers["Gov-Test-Scenario"] = call.testScenario;
		return send(
			this.#options,
			`${apiBaseUrl(this.#options)}/organisations/vat/${vrn}${path}`,
			{ method, headers, ...(body !== undefined ? { body } : {}) },
		);
	}

	/**
	 * A list query. HMRC answers 404 `NOT_FOUND` when "no associated data is
	 * found" (VAT (MTD) 1.0, obligations, liabilities and payments), which is
	 * an empty list, not a failure: the sandbox does it for any range outside
	 * its stub dates, production for a range without charges or payments.
	 */
	async #list(vrn: string, path: string, call: CallOptions) {
		try {
			return await this.#call("GET", vrn, path, call);
		} catch (error) {
			if (
				error instanceof HmrcApiError &&
				error.status === 404 &&
				error.code === "NOT_FOUND"
			) {
				return undefined;
			}
			throw error;
		}
	}

	/** `GET /obligations`: the periods to file, with the `periodKey` to file them under. */
	async getObligations(
		vrn: string,
		query: ObligationsQuery = { status: "O" },
		call: CallOptions = {},
	): Promise<VatObligation[]> {
		if (query.status !== "O" && (!query.from || !query.to)) {
			throw new HmrcError("from and to are required unless status is O");
		}
		const params = new URLSearchParams();
		for (const key of ["from", "to"] as const) {
			const value = query[key];
			if (!value) continue;
			if (!DATE.test(value)) throw new HmrcError(`${key} must be YYYY-MM-DD`);
			params.set(key, value);
		}
		if (query.status) params.set("status", query.status);
		const qs = params.toString();
		const found = await this.#list(vrn, `/obligations${qs ? `?${qs}` : ""}`, call);
		if (!found) return [];
		const { status, body } = found;
		const read = new ShapeReader("obligations response", status, body);
		return read
			.array(read.record(body, "body")["obligations"], "obligations")
			.map((item, i) => {
				const o = read.record(item, `obligations[${i}]`);
				return {
					periodKey: read.string(o["periodKey"], "periodKey"),
					start: read.string(o["start"], "start"),
					end: read.string(o["end"], "end"),
					due: read.string(o["due"], "due"),
					status:
						enumOf(["O", "F"], o["status"]) ??
						read.fail(`status ${String(o["status"])}`),
					received: read.optionalString(o["received"], "received"),
				};
			});
	}

	/**
	 * `POST /returns`: submits the return. It is checked against HMRC's rules
	 * first (`validateVatReturn`) and refused with `HmrcValidationError`
	 * without calling HMRC when it breaks one.
	 */
	async submitReturn(
		vrn: string,
		submission: VatReturnSubmission,
		call: CallOptions = {},
	): Promise<VatSubmissionReceipt> {
		const payload = vatReturnRequestBody(submission);
		const { status, body, headers } = await this.#call(
			"POST",
			vrn,
			"/returns",
			call,
			payload,
		);
		const read = new ShapeReader("submission receipt", status, body);
		const json = read.record(body, "body");
		return {
			processingDate: read.string(json["processingDate"], "processingDate"),
			formBundleNumber: read.string(json["formBundleNumber"], "formBundleNumber"),
			paymentIndicator: enumOf(["DD", "BANK"], json["paymentIndicator"]),
			chargeRefNumber: read.optionalString(
				json["chargeRefNumber"],
				"chargeRefNumber",
			),
			receiptId: headers.get("receipt-id") ?? undefined,
			receiptTimestamp: headers.get("receipt-timestamp") ?? undefined,
			correlationId: headers.get("x-correlationid") ?? undefined,
		};
	}

	/** `GET /returns/{periodKey}`: a return as HMRC holds it. */
	async getReturn(
		vrn: string,
		periodKey: string,
		call: CallOptions = {},
	): Promise<SubmittedVatReturn> {
		const { status, body } = await this.#call(
			"GET",
			vrn,
			// A `#` in a period key must be URL-encoded (VAT (MTD) 1.0, periodKey).
			`/returns/${encodeURIComponent(periodKey)}`,
			call,
		);
		const read = new ShapeReader("VAT return", status, body);
		const json = read.record(body, "body");
		return {
			periodKey: read.string(json["periodKey"], "periodKey"),
			vatDueSales: read.pence(json["vatDueSales"], "vatDueSales"),
			vatDueAcquisitions: read.pence(
				json["vatDueAcquisitions"],
				"vatDueAcquisitions",
			),
			totalVatDue: read.pence(json["totalVatDue"], "totalVatDue"),
			vatReclaimedCurrPeriod: read.pence(
				json["vatReclaimedCurrPeriod"],
				"vatReclaimedCurrPeriod",
			),
			netVatDue: read.pence(json["netVatDue"], "netVatDue"),
			totalValueSalesExVAT: read.pence(
				json["totalValueSalesExVAT"],
				"totalValueSalesExVAT",
			),
			totalValuePurchasesExVAT: read.pence(
				json["totalValuePurchasesExVAT"],
				"totalValuePurchasesExVAT",
			),
			totalValueGoodsSuppliedExVAT: read.pence(
				json["totalValueGoodsSuppliedExVAT"],
				"totalValueGoodsSuppliedExVAT",
			),
			totalAcquisitionsExVAT: read.pence(
				json["totalAcquisitionsExVAT"],
				"totalAcquisitionsExVAT",
			),
		};
	}

	#range(range: DateRange) {
		if (!DATE.test(range.from) || !DATE.test(range.to)) {
			throw new HmrcError("from and to must be YYYY-MM-DD");
		}
		return new URLSearchParams({ from: range.from, to: range.to }).toString();
	}

	/** `GET /liabilities`: charges on the VAT account in a date range (none: `[]`). */
	async getLiabilities(
		vrn: string,
		range: DateRange,
		call: CallOptions = {},
	): Promise<VatLiability[]> {
		const found = await this.#list(vrn, `/liabilities?${this.#range(range)}`, call);
		if (!found) return [];
		const { status, body } = found;
		const read = new ShapeReader("liabilities response", status, body);
		return read
			.array(read.record(body, "body")["liabilities"], "liabilities")
			.map((item, i) => {
				const l = read.record(item, `liabilities[${i}]`);
				const period = isRecord(l["taxPeriod"]) ? l["taxPeriod"] : undefined;
				return {
					taxPeriod: period
						? {
								from: read.string(period["from"], "taxPeriod.from"),
								to: read.string(period["to"], "taxPeriod.to"),
							}
						: undefined,
					type: read.string(l["type"], "type"),
					originalAmount: read.pence(l["originalAmount"], "originalAmount"),
					outstandingAmount: read.optionalPence(
						l["outstandingAmount"],
						"outstandingAmount",
					),
					due: read.optionalString(l["due"], "due"),
				};
			});
	}

	/** `GET /payments`: payments HMRC received in a date range (none: `[]`). */
	async getPayments(
		vrn: string,
		range: DateRange,
		call: CallOptions = {},
	): Promise<VatPayment[]> {
		const found = await this.#list(vrn, `/payments?${this.#range(range)}`, call);
		if (!found) return [];
		const { status, body } = found;
		const read = new ShapeReader("payments response", status, body);
		return read
			.array(read.record(body, "body")["payments"], "payments")
			.map((item, i) => {
				const p = read.record(item, `payments[${i}]`);
				return {
					amount: read.pence(p["amount"], "amount"),
					received: read.optionalString(p["received"], "received"),
				};
			});
	}

	/** `GET /information`: registration date and flat rate scheme. */
	async getInformation(vrn: string, call: CallOptions = {}): Promise<VatInformation> {
		const { status, body } = await this.#call("GET", vrn, "/information", call);
		const read = new ShapeReader("information response", status, body);
		const json = read.record(body, "body");
		const customer = isRecord(json["customerDetails"])
			? json["customerDetails"]
			: undefined;
		const frs = isRecord(json["flatRateScheme"])
			? json["flatRateScheme"]
			: undefined;
		return {
			customerDetails: customer
				? {
						effectiveRegistrationDate: read.optionalString(
							customer["effectiveRegistrationDate"],
							"effectiveRegistrationDate",
						),
					}
				: undefined,
			flatRateScheme: frs
				? {
						frsCategory: read.optionalString(
							frs["frsCategory"],
							"frsCategory",
						),
						startDate: read.optionalString(frs["startDate"], "startDate"),
					}
				: undefined,
		};
	}

	/** `GET /penalties`: late submission points and late payment penalties. */
	async getPenalties(vrn: string, call: CallOptions = {}): Promise<VatPenalties> {
		const { status, body } = await this.#call("GET", vrn, "/penalties", call);
		return readPenalties(new ShapeReader("penalties response", status, body), body);
	}

	/** `GET /financial-details/{penaltyChargeReference}`: the account entries behind a penalty charge. */
	async getFinancialDetails(
		vrn: string,
		penaltyChargeReference: string,
		call: CallOptions = {},
	): Promise<VatFinancialDetails> {
		const { status, body } = await this.#call(
			"GET",
			vrn,
			`/financial-details/${encodeURIComponent(penaltyChargeReference)}`,
			call,
		);
		return readFinancialDetails(
			new ShapeReader("financial details response", status, body),
			body,
		);
	}
}

const optionalRecord = (value: unknown): Json | undefined =>
	isRecord(value) ? value : undefined;

const records = (read: ShapeReader, value: unknown, at: string): Json[] =>
	value === undefined || value === null
		? []
		: read.array(value, at).map((item, i) => read.record(item, `${at}[${i}]`));

const readAppeals = (read: ShapeReader, value: unknown): PenaltyAppeal[] =>
	records(read, value, "appealInformation").map((a) => ({
		appealStatus: read.optionalString(a["appealStatus"], "appealStatus"),
		appealLevel: read.optionalString(a["appealLevel"], "appealLevel"),
	}));

const readLateSubmissionDetail = (
	read: ShapeReader,
	d: Json,
): LateSubmissionPenaltyDetail => ({
	penaltyNumber: read.string(d["penaltyNumber"], "penaltyNumber"),
	penaltyOrder: read.string(d["penaltyOrder"], "penaltyOrder"),
	penaltyCategory: enumOf(["point", "charge", "threshold"], d["penaltyCategory"]),
	penaltyStatus: enumOf(["active", "inactive"], d["penaltyStatus"]),
	frequencyAdjustmentPointIndicator: read.optionalString(
		d["frequencyAdjustmentPointIndicator"],
		"frequencyAdjustmentPointIndicator",
	),
	penaltyCreationDate: read.string(d["penaltyCreationDate"], "penaltyCreationDate"),
	penaltyExpiryDate: read.string(d["penaltyExpiryDate"], "penaltyExpiryDate"),
	expiryReason: read.optionalString(d["expiryReason"], "expiryReason"),
	communicationsDate: read.optionalString(
		d["communicationsDate"],
		"communicationsDate",
	),
	lateSubmissions: records(read, d["lateSubmissions"], "lateSubmissions").map(
		(s) => ({
			lateSubmissionID: read.string(s["lateSubmissionID"], "lateSubmissionID"),
			taxReturnStatus: enumOf(
				["Open", "Fulfilled", "Reversed"],
				s["taxReturnStatus"],
			),
			taxPeriodStartDate: read.optionalString(
				s["taxPeriodStartDate"],
				"taxPeriodStartDate",
			),
			taxPeriodEndDate: read.optionalString(
				s["taxPeriodEndDate"],
				"taxPeriodEndDate",
			),
			taxPeriodDueDate: read.optionalString(
				s["taxPeriodDueDate"],
				"taxPeriodDueDate",
			),
			returnReceiptDate: read.optionalString(
				s["returnReceiptDate"],
				"returnReceiptDate",
			),
		}),
	),
	appealInformation: readAppeals(read, d["appealInformation"]),
	chargeReference: read.optionalString(d["chargeReference"], "chargeReference"),
	chargeAmount: read.optionalPence(d["chargeAmount"], "chargeAmount"),
	chargeOutstandingAmount: read.optionalPence(
		d["chargeOutstandingAmount"],
		"chargeOutstandingAmount",
	),
	chargeDueDate: read.optionalString(d["chargeDueDate"], "chargeDueDate"),
});

const readLatePaymentDetail = (
	read: ShapeReader,
	d: Json,
): LatePaymentPenaltyDetail => ({
	principalChargeReference: read.string(
		d["principalChargeReference"],
		"principalChargeReference",
	),
	penaltyCategory: read.string(d["penaltyCategory"], "penaltyCategory"),
	penaltyStatus: enumOf(["accruing", "posted"], d["penaltyStatus"]),
	penaltyAmountAccruing: read.pence(
		d["penaltyAmountAccruing"],
		"penaltyAmountAccruing",
	),
	penaltyAmountPosted: read.pence(d["penaltyAmountPosted"], "penaltyAmountPosted"),
	penaltyAmountPaid: read.optionalPence(d["penaltyAmountPaid"], "penaltyAmountPaid"),
	penaltyAmountOutstanding: read.optionalPence(
		d["penaltyAmountOutstanding"],
		"penaltyAmountOutstanding",
	),
	latePaymentPenalty1LowerRateCalculationAmount: read.optionalPence(
		d["latePaymentPenalty1LowerRateCalculationAmount"],
		"latePaymentPenalty1LowerRateCalculationAmount",
	),
	latePaymentPenalty1LowerRatePercentage: read.optionalNumber(
		d["latePaymentPenalty1LowerRatePercentage"],
		"latePaymentPenalty1LowerRatePercentage",
	),
	latePaymentPenalty1HigherRateCalculationAmount: read.optionalPence(
		d["latePaymentPenalty1HigherRateCalculationAmount"],
		"latePaymentPenalty1HigherRateCalculationAmount",
	),
	latePaymentPenalty1HigherRatePercentage: read.optionalNumber(
		d["latePaymentPenalty1HigherRatePercentage"],
		"latePaymentPenalty1HigherRatePercentage",
	),
	latePaymentPenalty2Days: read.optionalString(
		d["latePaymentPenalty2Days"],
		"latePaymentPenalty2Days",
	),
	latePaymentPenalty2Percentage: read.optionalNumber(
		d["latePaymentPenalty2Percentage"],
		"latePaymentPenalty2Percentage",
	),
	penaltyChargeCreationDate: read.optionalString(
		d["penaltyChargeCreationDate"],
		"penaltyChargeCreationDate",
	),
	communicationsDate: read.optionalString(
		d["communicationsDate"],
		"communicationsDate",
	),
	penaltyChargeReference: read.optionalString(
		d["penaltyChargeReference"],
		"penaltyChargeReference",
	),
	penaltyChargeDueDate: read.optionalString(
		d["penaltyChargeDueDate"],
		"penaltyChargeDueDate",
	),
	appealInformation: readAppeals(read, d["appealInformation"]),
	principalChargeDocNumber: read.string(
		d["principalChargeDocNumber"],
		"principalChargeDocNumber",
	),
	principalChargeBillingFrom: read.string(
		d["principalChargeBillingFrom"],
		"principalChargeBillingFrom",
	),
	principalChargeBillingTo: read.string(
		d["principalChargeBillingTo"],
		"principalChargeBillingTo",
	),
	principalChargeDueDate: read.string(
		d["principalChargeDueDate"],
		"principalChargeDueDate",
	),
	principalChargeLatestClearing: read.optionalString(
		d["principalChargeLatestClearing"],
		"principalChargeLatestClearing",
	),
	timeToPay: records(read, d["timeToPay"], "timeToPay").map((t) => ({
		timeToPayStartDate: read.optionalString(
			t["timeToPayStartDate"],
			"timeToPayStartDate",
		),
		timeToPayEndDate: read.optionalString(
			t["timeToPayEndDate"],
			"timeToPayEndDate",
		),
	})),
});

const readPenalties = (read: ShapeReader, body: unknown): VatPenalties => {
	const json = read.record(body, "body");
	const totals = optionalRecord(json["totalisations"]);
	const lsp = optionalRecord(json["lateSubmissionPenalty"]);
	const lpp = optionalRecord(json["latePaymentPenalty"]);
	const summary = lsp
		? read.record(lsp["summary"], "lateSubmissionPenalty.summary")
		: undefined;
	return {
		totalisations: totals
			? {
					lateSubmissionPenaltyTotalValue: read.optionalPence(
						totals["lateSubmissionPenaltyTotalValue"],
						"lateSubmissionPenaltyTotalValue",
					),
					penalisedPrincipalTotal: read.optionalPence(
						totals["penalisedPrincipalTotal"],
						"penalisedPrincipalTotal",
					),
					latePaymentPenaltyPostedTotal: read.optionalPence(
						totals["latePaymentPenaltyPostedTotal"],
						"latePaymentPenaltyPostedTotal",
					),
					latePaymentPenaltyEstimateTotal: read.optionalPence(
						totals["latePaymentPenaltyEstimateTotal"],
						"latePaymentPenaltyEstimateTotal",
					),
				}
			: undefined,
		lateSubmissionPenalty:
			lsp && summary
				? {
						summary: {
							activePenaltyPoints: read.number(
								summary["activePenaltyPoints"],
								"activePenaltyPoints",
							),
							inactivePenaltyPoints: read.number(
								summary["inactivePenaltyPoints"],
								"inactivePenaltyPoints",
							),
							periodOfComplianceAchievement: read.string(
								summary["periodOfComplianceAchievement"],
								"periodOfComplianceAchievement",
							),
							regimeThreshold: read.number(
								summary["regimeThreshold"],
								"regimeThreshold",
							),
							penaltyChargeAmount: read.pence(
								summary["penaltyChargeAmount"],
								"penaltyChargeAmount",
							),
						},
						details: records(
							read,
							lsp["details"],
							"lateSubmissionPenalty.details",
						).map((d) => readLateSubmissionDetail(read, d)),
					}
				: undefined,
		latePaymentPenalty: lpp
			? {
					details: records(
						read,
						lpp["details"],
						"latePaymentPenalty.details",
					).map((d) => readLatePaymentDetail(read, d)),
				}
			: undefined,
	};
};

const readFinancialDetails = (
	read: ShapeReader,
	body: unknown,
): VatFinancialDetails => {
	const json = read.record(body, "body");
	const totals = optionalRecord(json["totalisations"]);
	const extra = totals
		? optionalRecord(totals["additionalReceivableTotalisations"])
		: undefined;
	return {
		totalisations: totals
			? {
					totalOverdue: read.optionalPence(
						totals["totalOverdue"],
						"totalOverdue",
					),
					totalNotYetDue: read.optionalPence(
						totals["totalNotYetDue"],
						"totalNotYetDue",
					),
					totalBalance: read.optionalPence(
						totals["totalBalance"],
						"totalBalance",
					),
					totalCredit: read.optionalPence(
						totals["totalCredit"],
						"totalCredit",
					),
					totalCleared: read.optionalPence(
						totals["totalCleared"],
						"totalCleared",
					),
					additionalReceivableTotalisations: extra
						? {
								totalAccountPostedInterest: read.optionalPence(
									extra["totalAccountPostedInterest"],
									"totalAccountPostedInterest",
								),
								totalAccountAccruingInterest: read.optionalPence(
									extra["totalAccountAccruingInterest"],
									"totalAccountAccruingInterest",
								),
							}
						: undefined,
				}
			: undefined,
		documentDetails: records(read, json["documentDetails"], "documentDetails").map(
			(d): FinancialDocument => {
				const interest = optionalRecord(d["documentInterestTotals"]);
				return {
					postingDate: read.optionalString(d["postingDate"], "postingDate"),
					issueDate: read.optionalString(d["issueDate"], "issueDate"),
					documentInterestTotals: interest
						? {
								interestPostedAmount: read.optionalPence(
									interest["interestPostedAmount"],
									"interestPostedAmount",
								),
								interestAccruingAmount: read.optionalPence(
									interest["interestAccruingAmount"],
									"interestAccruingAmount",
								),
							}
						: undefined,
					documentTotalAmount: read.optionalPence(
						d["documentTotalAmount"],
						"documentTotalAmount",
					),
					documentClearedAmount: read.optionalPence(
						d["documentClearedAmount"],
						"documentClearedAmount",
					),
					documentOutstandingAmount: read.optionalPence(
						d["documentOutstandingAmount"],
						"documentOutstandingAmount",
					),
					lineItemDetails: records(
						read,
						d["lineItemDetails"],
						"lineItemDetails",
					).map((l) => {
						const li = optionalRecord(l["lineItemInterestDetails"]);
						return {
							chargeDescription: read.optionalString(
								l["chargeDescription"],
								"chargeDescription",
							),
							periodFromDate: read.optionalString(
								l["periodFromDate"],
								"periodFromDate",
							),
							periodToDate: read.optionalString(
								l["periodToDate"],
								"periodToDate",
							),
							netDueDate: read.optionalString(
								l["netDueDate"],
								"netDueDate",
							),
							amount: read.optionalPence(l["amount"], "amount"),
							lineItemInterestDetails: li
								? {
										interestStartDate: read.optionalString(
											li["interestStartDate"],
											"interestStartDate",
										),
										currentInterestRate: read.optionalNumber(
											li["currentInterestRate"],
											"currentInterestRate",
										),
										interestPostedAmount: read.optionalPence(
											li["interestPostedAmount"],
											"interestPostedAmount",
										),
										interestAccruingAmount: read.optionalPence(
											li["interestAccruingAmount"],
											"interestAccruingAmount",
										),
									}
								: undefined,
						};
					}),
				};
			},
		),
	};
};
