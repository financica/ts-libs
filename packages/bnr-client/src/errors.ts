/**
 * Base class for every error thrown by this package. Network failures,
 * timeouts and aborts are wrapped in a `BnrError` with `cause` set to the
 * original rejection.
 */
export class BnrError extends Error {
	override readonly cause?: unknown;

	constructor(message: string, options?: { cause?: unknown }) {
		super(message, options);
		this.name = "BnrError";
		this.cause = options?.cause;
	}
}

/** The BNR feed returned a non-2xx response. */
export class BnrApiError extends BnrError {
	readonly status: number;
	/** The raw response body. */
	readonly details: string;

	constructor(status: number, details: string) {
		super(`BNR rate feed returned HTTP ${status}`);
		this.name = "BnrApiError";
		this.status = status;
		this.details = details;
	}
}

/** The document is a BNR rate feed but cannot be read. */
export class BnrParseError extends BnrError {
	constructor(message: string, options?: { cause?: unknown }) {
		super(message, options);
		this.name = "BnrParseError";
	}
}
