/**
 * Base class for every error thrown by this package. Network failures,
 * timeouts and aborts are wrapped in an `AnafError` with `cause` set to the
 * original rejection.
 */
export class AnafError extends Error {
	override readonly cause?: unknown;

	constructor(message: string, options?: { cause?: unknown }) {
		super(message, options);
		this.name = "AnafError";
		this.cause = options?.cause;
	}
}

/**
 * ANAF answered with a non-2xx status, or with a 2xx body that is not the
 * JSON the service documents. `details` is the parsed body when it is JSON,
 * otherwise the raw text.
 */
export class AnafApiError extends AnafError {
	readonly status: number;
	readonly details: unknown;

	constructor(message: string, status: number, details: unknown) {
		super(message);
		this.name = "AnafApiError";
		this.status = status;
		this.details = details;
	}
}
