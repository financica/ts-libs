import { HmrcCt600Error } from "../errors.js";

/**
 * Error families of the GovTalk layer (ts-libs CONVENTIONS.md, "Errors"),
 * all under the package's `HmrcCt600Error`.
 *
 * - `GovTalkParseError`: XML that is malformed, or a GovTalk message that
 *   lacks something the protocol makes mandatory.
 * - `GovTalkInputError`: a builder was given input the protocol cannot carry
 *   (a programmer error, never an HMRC outcome).
 * - `TransactionEngineError` and `TransactionEngineApiError`: transport
 *   failures talking to the Transaction Engine. A GovTalk error message
 *   (SUBMISSION_ERROR, a business error response) is an outcome, returned as
 *   a parsed message, never thrown.
 */

export class GovTalkParseError extends HmrcCt600Error {
	constructor(message: string, options?: { cause?: unknown }) {
		super(message, options);
		this.name = "GovTalkParseError";
	}
}

export class GovTalkInputError extends HmrcCt600Error {
	constructor(message: string) {
		super(message);
		this.name = "GovTalkInputError";
	}
}

export class TransactionEngineError extends HmrcCt600Error {
	constructor(message: string, options?: { cause?: unknown }) {
		super(message, options);
		this.name = "TransactionEngineError";
	}
}

/** The Transaction Engine answered with an HTTP status other than 2xx, or with something that is not a GovTalk message. */
export class TransactionEngineApiError extends TransactionEngineError {
	readonly status: number;
	/** The response body as received. */
	readonly details: string;
	constructor(
		message: string,
		status: number,
		details: string,
		options?: { cause?: unknown },
	) {
		super(message, options);
		this.name = "TransactionEngineApiError";
		this.status = status;
		this.details = details;
	}
}
