import { CompaniesHouseFilingValidationError } from "./errors.js";

/**
 * `<TransactionID>`: the envelope schema allows up to 32 hexadecimal digits
 * (Egov_ch-v2-0.xsd, `[0-9A-F]{0,32}`), and TIS v5.3 section 2.1 asks that
 * each be unique and "greater than the last". This generator returns decimal
 * digits (a subset of hex) built from the clock in microseconds, kept strictly
 * increasing within the process.
 */
export const createTransactionIdGenerator = (
	now: () => number = Date.now,
): (() => string) => {
	let last = 0n;
	return () => {
		const candidate = BigInt(Math.trunc(now())) * 1000n;
		last = candidate > last ? candidate : last + 1n;
		return last.toString();
	};
};

const TRANSACTION_ID = /^[0-9A-F]{1,32}$/;

export const assertTransactionId = (value: string): string => {
	if (!TRANSACTION_ID.test(value)) {
		throw new CompaniesHouseFilingValidationError(
			"transactionId",
			"must be 1 to 32 characters of 0-9 and A-F",
		);
	}
	return value;
};

const SUBMISSION_NUMBER = /^[A-Za-z0-9]{6}$/;
const SUBMISSION_MAX = 36 ** 6 - 1;

/**
 * `<SubmissionNumber>`: exactly 6 characters (FormSubmission-v2-11.xsd), unique
 * per presenter for ever. TIS v5.3 section 2.2: a reused number is rejected,
 * and a poll for it answers about the first use. The presenter's software must
 * allocate it from a persisted sequence; this formats sequence `n` as 6
 * uppercase base-36 characters (`0` is `000000`, about 2.2 billion values).
 */
export const formatSubmissionNumber = (sequence: number): string => {
	if (!Number.isSafeInteger(sequence) || sequence < 0 || sequence > SUBMISSION_MAX) {
		throw new CompaniesHouseFilingValidationError(
			"submissionNumber",
			`sequence must be an integer from 0 to ${SUBMISSION_MAX}`,
		);
	}
	return sequence.toString(36).toUpperCase().padStart(6, "0");
};

export const assertSubmissionNumber = (value: string): string => {
	if (!SUBMISSION_NUMBER.test(value)) {
		throw new CompaniesHouseFilingValidationError(
			"submissionNumber",
			"must be exactly 6 letters or digits",
		);
	}
	return value;
};
