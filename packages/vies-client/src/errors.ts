/**
 * Base class for every error thrown by this package. Network failures,
 * timeouts and aborts are wrapped in a `ViesError` with `cause` set to the
 * original rejection.
 */
export class ViesError extends Error {
	override readonly cause?: unknown;

	constructor(message: string, options?: { cause?: unknown }) {
		super(message, options);
		this.name = "ViesError";
		this.cause = options?.cause;
	}
}

/**
 * VIES answered with a non-2xx status, or with a 2xx body that is not a check
 * result. `details` is the parsed body when it is JSON, otherwise the raw text.
 */
export class ViesApiError extends ViesError {
	readonly status: number;
	readonly details: unknown;

	constructor(message: string, status: number, details: unknown) {
		super(message);
		this.name = "ViesApiError";
		this.status = status;
		this.details = details;
	}
}

/**
 * Error codes VIES gives when it could not ask the member state right now:
 * the state's service is down or throttled, or VIES itself is. Retrying later
 * can succeed.
 */
const TRANSIENT_CODES: ReadonlySet<string> = new Set([
	"SERVICE_UNAVAILABLE",
	"MS_UNAVAILABLE",
	"TIMEOUT",
	"MS_MAX_CONCURRENT_REQ",
	"MS_MAX_CONCURRENT_REQ_TIME",
	"GLOBAL_MAX_CONCURRENT_REQ",
	"GLOBAL_MAX_CONCURRENT_REQ_TIME",
]);

/**
 * VIES declined to check the number and said why in `codes`
 * (`{ actionSucceed: false, errorWrappers: [...] }`). It sends this with a 200
 * as often as with an error status. `transient` is true when every code means
 * "not now" (a member state down or throttled) rather than a bad request such
 * as `INVALID_INPUT`.
 */
export class ViesRefusalError extends ViesApiError {
	readonly codes: string[];

	constructor(status: number, codes: string[], details: unknown) {
		super(
			`VIES refused the check (${codes.join(", ") || "no code given"})`,
			status,
			details,
		);
		this.name = "ViesRefusalError";
		this.codes = codes;
	}

	get transient(): boolean {
		return (
			this.codes.length > 0 &&
			this.codes.every((code) => TRANSIENT_CODES.has(code))
		);
	}
}
