/**
 * Base class for every error thrown by this package. Network failures,
 * timeouts and aborts are wrapped in an `HmrcError` with `cause` set to the
 * original rejection.
 */
export class HmrcError extends Error {
	override readonly cause?: unknown;

	constructor(message: string, options?: { cause?: unknown }) {
		super(message, options);
		this.name = "HmrcError";
		this.cause = options?.cause;
	}
}

/** One field HMRC rejected inside an `INVALID_REQUEST` (the submit endpoint). */
export interface HmrcFieldError {
	code: string;
	message: string;
	/** JSON pointer of the field, such as `/totalVatDue`. */
	path: string;
}

/**
 * HMRC answered with a non-2xx status, or with a 2xx body that is not the
 * documented shape. `details` is the parsed body when it is JSON, otherwise
 * the raw text.
 *
 * `code` is HMRC's error code (`VRN_INVALID`, `DUPLICATE_SUBMISSION`,
 * `INVALID_CREDENTIALS`, or an OAuth `invalid_grant`): HMRC documents it as
 * the stable value to branch on, unlike the message. `errors` lists the
 * fields of an `INVALID_REQUEST`.
 */
export class HmrcApiError extends HmrcError {
	readonly status: number;
	readonly details: unknown;
	readonly code: string | undefined;
	readonly errors: HmrcFieldError[];
	/** HMRC's `X-CorrelationId`, to quote to its support desk. */
	readonly correlationId: string | undefined;

	constructor(
		message: string,
		status: number,
		details: unknown,
		extra: {
			code?: string | undefined;
			errors?: HmrcFieldError[] | undefined;
			correlationId?: string | undefined;
		} = {},
	) {
		super(message);
		this.name = "HmrcApiError";
		this.status = status;
		this.details = details;
		this.code = extra.code;
		this.errors = extra.errors ?? [];
		this.correlationId = extra.correlationId;
	}

	/**
	 * HMRC's rate limit (3 requests a second per application, a 429). Pause
	 * before retrying.
	 */
	get rateLimited(): boolean {
		return this.status === 429;
	}
}

/** One rule a value broke, as a JSON pointer and a code. */
export interface HmrcValidationIssue {
	/** The field, as a JSON pointer (`/netVatDue`) or a header name. */
	path: string;
	/**
	 * For a VAT return, HMRC's own code for the same rule
	 * (`VAT_TOTAL_VALUE`, `VAT_NET_VALUE`, `INVALID_MONETARY_AMOUNT`,
	 * `PERIOD_KEY_INVALID`, `NOT_FINALISED`). For fraud prevention headers,
	 * `MISSING_HEADER`, `EMPTY_HEADER`, `INVALID_HEADER` or
	 * `INCONSISTENT_HEADERS`.
	 */
	code: string;
	message: string;
}

/**
 * A value was refused before anything was sent to HMRC: a VAT return that
 * breaks one of HMRC's validation rules, or fraud prevention data that does
 * not meet the specification.
 */
export class HmrcValidationError extends HmrcError {
	readonly issues: HmrcValidationIssue[];

	constructor(message: string, issues: HmrcValidationIssue[]) {
		super(
			`${message}: ${issues.map((issue) => `${issue.path} ${issue.message}`).join("; ")}`,
		);
		this.name = "HmrcValidationError";
		this.issues = issues;
	}
}
