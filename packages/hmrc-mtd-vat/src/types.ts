/**
 * What the VAT (MTD) API 1.0 returns, with every monetary amount in integer
 * pence (HMRC sends pounds to two decimals). Dates are `YYYY-MM-DD` strings
 * as HMRC sends them. Field names are HMRC's.
 */

import type { VatReturn } from "./vat-return.js";

export interface VatObligation {
	periodKey: string;
	start: string;
	end: string;
	due: string;
	/** `O` open, `F` fulfilled. */
	status: "O" | "F";
	/** When the return was received; fulfilled obligations only. */
	received?: string | undefined;
}

export interface VatSubmissionReceipt {
	/** When HMRC processed the return (ISO 8601). */
	processingDate: string;
	/** HMRC's 12-digit reference for the stored return. */
	formBundleNumber: string;
	/** `DD`: a debit HMRC will collect; `BANK`: a credit HMRC will repay. */
	paymentIndicator?: "DD" | "BANK" | undefined;
	/** Present when box 5 is a debit. */
	chargeRefNumber?: string | undefined;
	/** The `Receipt-ID` header: keep it as the proof of submission. */
	receiptId?: string | undefined;
	/** The `Receipt-Timestamp` header. */
	receiptTimestamp?: string | undefined;
	correlationId?: string | undefined;
}

/** A return as HMRC stored it (no `finalised` flag on the way back). */
export type SubmittedVatReturn = VatReturn;

export interface VatLiability {
	taxPeriod?: { from: string; to: string } | undefined;
	/** HMRC's charge type, such as `VAT Return Debit Charge`. */
	type: string;
	originalAmount: number;
	outstandingAmount?: number | undefined;
	due?: string | undefined;
}

export interface VatPayment {
	amount: number;
	received?: string | undefined;
}

export interface VatInformation {
	customerDetails?: { effectiveRegistrationDate?: string | undefined } | undefined;
	flatRateScheme?:
		| {
				/** HMRC's flat rate category code, `001` to `055` or `999`. */
				frsCategory?: string | undefined;
				startDate?: string | undefined;
		  }
		| undefined;
}

export interface LateSubmission {
	lateSubmissionID: string;
	taxReturnStatus?: "Open" | "Fulfilled" | "Reversed" | undefined;
	taxPeriodStartDate?: string | undefined;
	taxPeriodEndDate?: string | undefined;
	taxPeriodDueDate?: string | undefined;
	returnReceiptDate?: string | undefined;
}

export interface PenaltyAppeal {
	appealStatus?: string | undefined;
	appealLevel?: string | undefined;
}

export interface LateSubmissionPenaltyDetail {
	penaltyNumber: string;
	penaltyOrder: string;
	penaltyCategory?: "point" | "charge" | "threshold" | undefined;
	penaltyStatus?: "active" | "inactive" | undefined;
	frequencyAdjustmentPointIndicator?: string | undefined;
	penaltyCreationDate: string;
	penaltyExpiryDate: string;
	expiryReason?: string | undefined;
	communicationsDate?: string | undefined;
	lateSubmissions: LateSubmission[];
	appealInformation: PenaltyAppeal[];
	chargeReference?: string | undefined;
	chargeAmount?: number | undefined;
	chargeOutstandingAmount?: number | undefined;
	chargeDueDate?: string | undefined;
}

export interface LatePaymentPenaltyDetail {
	principalChargeReference: string;
	/** `LPP1` or `LPP2`. */
	penaltyCategory: string;
	penaltyStatus?: "accruing" | "posted" | undefined;
	penaltyAmountAccruing: number;
	penaltyAmountPosted: number;
	penaltyAmountPaid?: number | undefined;
	penaltyAmountOutstanding?: number | undefined;
	latePaymentPenalty1LowerRateCalculationAmount?: number | undefined;
	/** A percentage, not money. */
	latePaymentPenalty1LowerRatePercentage?: number | undefined;
	latePaymentPenalty1HigherRateCalculationAmount?: number | undefined;
	latePaymentPenalty1HigherRatePercentage?: number | undefined;
	latePaymentPenalty2Days?: string | undefined;
	latePaymentPenalty2Percentage?: number | undefined;
	penaltyChargeCreationDate?: string | undefined;
	communicationsDate?: string | undefined;
	penaltyChargeReference?: string | undefined;
	penaltyChargeDueDate?: string | undefined;
	appealInformation: PenaltyAppeal[];
	principalChargeDocNumber: string;
	principalChargeBillingFrom: string;
	principalChargeBillingTo: string;
	principalChargeDueDate: string;
	principalChargeLatestClearing?: string | undefined;
	timeToPay: {
		timeToPayStartDate?: string | undefined;
		timeToPayEndDate?: string | undefined;
	}[];
}

export interface VatPenalties {
	totalisations?:
		| {
				lateSubmissionPenaltyTotalValue?: number | undefined;
				penalisedPrincipalTotal?: number | undefined;
				latePaymentPenaltyPostedTotal?: number | undefined;
				latePaymentPenaltyEstimateTotal?: number | undefined;
		  }
		| undefined;
	lateSubmissionPenalty?:
		| {
				summary: {
					activePenaltyPoints: number;
					inactivePenaltyPoints: number;
					periodOfComplianceAchievement: string;
					regimeThreshold: number;
					penaltyChargeAmount: number;
				};
				details: LateSubmissionPenaltyDetail[];
		  }
		| undefined;
	latePaymentPenalty?: { details: LatePaymentPenaltyDetail[] } | undefined;
}

export interface FinancialLineItem {
	chargeDescription?: string | undefined;
	periodFromDate?: string | undefined;
	periodToDate?: string | undefined;
	netDueDate?: string | undefined;
	amount?: number | undefined;
	lineItemInterestDetails?:
		| {
				interestStartDate?: string | undefined;
				/** A rate, not money. */
				currentInterestRate?: number | undefined;
				interestPostedAmount?: number | undefined;
				interestAccruingAmount?: number | undefined;
		  }
		| undefined;
}

export interface FinancialDocument {
	postingDate?: string | undefined;
	issueDate?: string | undefined;
	documentInterestTotals?:
		| {
				interestPostedAmount?: number | undefined;
				interestAccruingAmount?: number | undefined;
		  }
		| undefined;
	documentTotalAmount?: number | undefined;
	documentClearedAmount?: number | undefined;
	documentOutstandingAmount?: number | undefined;
	lineItemDetails: FinancialLineItem[];
}

export interface VatFinancialDetails {
	totalisations?:
		| {
				totalOverdue?: number | undefined;
				totalNotYetDue?: number | undefined;
				totalBalance?: number | undefined;
				totalCredit?: number | undefined;
				totalCleared?: number | undefined;
				additionalReceivableTotalisations?:
					| {
							totalAccountPostedInterest?: number | undefined;
							totalAccountAccruingInterest?: number | undefined;
					  }
					| undefined;
		  }
		| undefined;
	documentDetails: FinancialDocument[];
}
