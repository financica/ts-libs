import { HmrcValidationError, type HmrcValidationIssue } from "./errors.js";

/**
 * The nine-box VAT return, every amount in integer pence. Field names are
 * HMRC's (VAT (MTD) API 1.0, `VATReturnDeclaration`); the box numbers are the
 * ones on the return (VAT Notice 700/12, section 3).
 */
export interface VatReturn {
	/**
	 * The period's key, taken from the obligation (never computed): four
	 * characters, letters, digits or `#`.
	 */
	periodKey: string;
	/** Box 1: VAT due on sales and other outputs. */
	vatDueSales: number;
	/** Box 2: VAT due on acquisitions (Northern Ireland goods from the EU). */
	vatDueAcquisitions: number;
	/** Box 3: box 1 plus box 2. */
	totalVatDue: number;
	/** Box 4: VAT reclaimed on purchases and other inputs. */
	vatReclaimedCurrPeriod: number;
	/** Box 5: the difference between boxes 3 and 4, never negative. */
	netVatDue: number;
	/** Box 6: total sales excluding VAT, whole pounds (a multiple of 100 pence). */
	totalValueSalesExVAT: number;
	/** Box 7: total purchases excluding VAT, whole pounds. */
	totalValuePurchasesExVAT: number;
	/** Box 8: goods supplied to the EU excluding VAT (Northern Ireland), whole pounds. */
	totalValueGoodsSuppliedExVAT: number;
	/** Box 9: acquisitions from the EU excluding VAT (Northern Ireland), whole pounds. */
	totalAcquisitionsExVAT: number;
}

/** A return ready to send: the user has declared it final. */
export interface VatReturnSubmission extends VatReturn {
	/**
	 * The user's declaration that the return is complete and correct. HMRC
	 * refuses `false` (`NOT_FINALISED`); the software must show the
	 * declaration text and record the user's agreement.
	 */
	finalised: true;
}

/** Boxes 1, 2, 4 and 6 to 9; `buildVatReturn` derives 3 and 5. */
export type VatReturnInput = Omit<VatReturn, "totalVatDue" | "netVatDue">;

/**
 * Ranges from HMRC's OpenAPI specification for VAT (MTD) 1.0
 * (`VATReturnDeclaration`, downloaded 2026-12-28 from
 * https://developer.service.hmrc.gov.uk/api-documentation/docs/api/download/vat-api/1.0/application.yaml):
 * boxes 1 to 4 between -9,999,999,999,999.99 and 9,999,999,999,999.99 to two
 * decimals; box 5 between 0 and 99,999,999,999.99; boxes 6 to 9 between
 * -9,999,999,999,999 and 9,999,999,999,999 with "2 zeroed decimal places".
 */
const DECIMAL_BOX_LIMIT = 999_999_999_999_999; // pence
const NET_VAT_LIMIT = 9_999_999_999_999; // pence
const WHOLE_POUND_BOX_LIMIT = 999_999_999_999_900; // pence

const DECIMAL_BOXES = [
	"vatDueSales",
	"vatDueAcquisitions",
	"totalVatDue",
	"vatReclaimedCurrPeriod",
] as const;

const WHOLE_POUND_BOXES = [
	"totalValueSalesExVAT",
	"totalValuePurchasesExVAT",
	"totalValueGoodsSuppliedExVAT",
	"totalAcquisitionsExVAT",
] as const;

/**
 * Four characters: HMRC describes the key as "four alphanumeric characters"
 * that occasionally include `#`.
 */
const PERIOD_KEY = /^[A-Za-z0-9#]{4}$/;

/** Derives box 3 (1 + 2) and box 5 (|3 - 4|) from the other boxes. */
export const buildVatReturn = (input: VatReturnInput): VatReturn => {
	const totalVatDue = input.vatDueSales + input.vatDueAcquisitions;
	return {
		...input,
		totalVatDue,
		netVatDue: Math.abs(totalVatDue - input.vatReclaimedCurrPeriod),
	};
};

/**
 * Every rule HMRC checks on submission that can be checked without HMRC, with
 * HMRC's own error codes. An empty list means HMRC's schema and arithmetic
 * checks will pass; HMRC can still refuse for its own state
 * (`DUPLICATE_SUBMISSION`, `TAX_PERIOD_NOT_ENDED`).
 *
 * - `VAT_TOTAL_VALUE`: "totalVatDue should be equal to vatDueSales +
 *   vatDueAcquisitions".
 * - `VAT_NET_VALUE`: "netVatDue should be the difference between the largest
 *   and the smallest values among totalVatDue and vatReclaimedCurrPeriod",
 *   that is |box 3 - box 4|, never negative (a repayment is shown by box 4
 *   exceeding box 3, not by the sign of box 5).
 * - `INVALID_MONETARY_AMOUNT`: a value outside its range, or not to the
 *   precision the box takes (pence for 1 to 5, whole pounds for 6 to 9).
 * - `PERIOD_KEY_INVALID`, `NOT_FINALISED`.
 */
export const validateVatReturn = (
	value: VatReturn & { finalised?: boolean },
): HmrcValidationIssue[] => {
	const issues: HmrcValidationIssue[] = [];
	const add = (field: string, code: string, message: string) =>
		issues.push({ path: `/${field}`, code, message });

	if (typeof value.periodKey !== "string" || !PERIOD_KEY.test(value.periodKey)) {
		add(
			"periodKey",
			"PERIOD_KEY_INVALID",
			"must be the obligation's 4-character period key",
		);
	}
	let integral = true;
	const checkInteger = (field: keyof VatReturn, amount: number) => {
		if (!Number.isSafeInteger(amount)) {
			integral = false;
			add(field, "INVALID_MONETARY_AMOUNT", "must be an integer number of pence");
			return false;
		}
		return true;
	};
	for (const field of DECIMAL_BOXES) {
		const amount = value[field];
		if (checkInteger(field, amount) && Math.abs(amount) > DECIMAL_BOX_LIMIT) {
			add(
				field,
				"INVALID_MONETARY_AMOUNT",
				"must be between -9,999,999,999,999.99 and 9,999,999,999,999.99",
			);
		}
	}
	if (checkInteger("netVatDue", value.netVatDue)) {
		if (value.netVatDue < 0 || value.netVatDue > NET_VAT_LIMIT) {
			add(
				"netVatDue",
				"INVALID_MONETARY_AMOUNT",
				"must be between 0 and 99,999,999,999.99",
			);
		}
	}
	for (const field of WHOLE_POUND_BOXES) {
		const amount = value[field];
		if (!checkInteger(field, amount)) continue;
		if (amount % 100 !== 0) {
			add(
				field,
				"INVALID_MONETARY_AMOUNT",
				"must be whole pounds (HMRC's specification: 2 zeroed decimal places)",
			);
		} else if (Math.abs(amount) > WHOLE_POUND_BOX_LIMIT) {
			add(
				field,
				"INVALID_MONETARY_AMOUNT",
				"must be between -9,999,999,999,999 and 9,999,999,999,999",
			);
		}
	}
	if (integral) {
		if (value.totalVatDue !== value.vatDueSales + value.vatDueAcquisitions) {
			add(
				"totalVatDue",
				"VAT_TOTAL_VALUE",
				"must equal vatDueSales + vatDueAcquisitions (box 3 = box 1 + box 2)",
			);
		}
		if (
			value.netVatDue !==
			Math.abs(value.totalVatDue - value.vatReclaimedCurrPeriod)
		) {
			add(
				"netVatDue",
				"VAT_NET_VALUE",
				"must equal the difference between totalVatDue and vatReclaimedCurrPeriod (box 5 = |box 3 - box 4|)",
			);
		}
	}
	// A submission always carries the declaration; a draft may leave it out.
	if ("finalised" in value && value.finalised !== true) {
		add("finalised", "NOT_FINALISED", "the user must declare the return final");
	}
	return issues;
};

/** Pence to the pounds number HMRC's JSON carries (`10545` to `105.45`). */
const pounds = (pence: number) => pence / 100;

/**
 * The JSON body for `POST /organisations/vat/{vrn}/returns`. Throws
 * `HmrcValidationError` when the return breaks a rule HMRC would refuse it
 * for, so a refusal is never a round trip.
 */
export const vatReturnRequestBody = (submission: VatReturnSubmission): string => {
	const issues = validateVatReturn(submission);
	if (issues.length > 0) {
		throw new HmrcValidationError(
			"The VAT return would be refused by HMRC",
			issues,
		);
	}
	return JSON.stringify({
		periodKey: submission.periodKey,
		vatDueSales: pounds(submission.vatDueSales),
		vatDueAcquisitions: pounds(submission.vatDueAcquisitions),
		totalVatDue: pounds(submission.totalVatDue),
		vatReclaimedCurrPeriod: pounds(submission.vatReclaimedCurrPeriod),
		netVatDue: pounds(submission.netVatDue),
		totalValueSalesExVAT: pounds(submission.totalValueSalesExVAT),
		totalValuePurchasesExVAT: pounds(submission.totalValuePurchasesExVAT),
		totalValueGoodsSuppliedExVAT: pounds(submission.totalValueGoodsSuppliedExVAT),
		totalAcquisitionsExVAT: pounds(submission.totalAcquisitionsExVAT),
		finalised: true,
	});
};
