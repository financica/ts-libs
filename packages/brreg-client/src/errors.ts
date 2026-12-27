/**
 * Base class for every error thrown by this package. Network failures,
 * timeouts and aborts are wrapped in a `BrregError` with `cause` set to the
 * original rejection.
 */
export class BrregError extends Error {
	override readonly cause?: unknown;

	constructor(message: string, options?: { cause?: unknown }) {
		super(message, options);
		this.name = "BrregError";
		this.cause = options?.cause;
	}
}

/**
 * The register answered with an unexpected status, or with a body that is not
 * the JSON it documents. `details` is the parsed body when it is JSON,
 * otherwise the raw text.
 */
export class BrregApiError extends BrregError {
	readonly status: number;
	readonly details: unknown;

	constructor(message: string, status: number, details: unknown) {
		super(message);
		this.name = "BrregApiError";
		this.status = status;
		this.details = details;
	}
}
