/**
 * Base class for every error thrown by this package. Network failures,
 * timeouts and aborts are wrapped in a `CompaniesHouseFilingError` with
 * `cause` set to the original rejection.
 */
export class CompaniesHouseFilingError extends Error {
	override readonly cause?: unknown;

	constructor(message: string, options?: { cause?: unknown }) {
		super(message, options);
		this.name = "CompaniesHouseFilingError";
		this.cause = options?.cause;
	}
}

/**
 * An input the gateway's schemas or the Technical Interface Specification
 * would refuse, caught before anything is sent. `field` names the input.
 */
export class CompaniesHouseFilingValidationError extends CompaniesHouseFilingError {
	readonly field: string;

	constructor(field: string, message: string) {
		super(`${field}: ${message}`);
		this.name = "CompaniesHouseFilingValidationError";
		this.field = field;
	}
}

/**
 * The gateway answered with a non-2xx status, or with a body that is not a
 * GovTalk message. `details` is the raw response text.
 */
export class CompaniesHouseFilingApiError extends CompaniesHouseFilingError {
	readonly status: number;
	readonly details: unknown;

	constructor(message: string, status: number, details: unknown) {
		super(message);
		this.name = "CompaniesHouseFilingApiError";
		this.status = status;
		this.details = details;
	}
}

/** One `<GovTalkErrors><Error>` of a gateway reply. */
export interface GovTalkError {
	raisedBy: string;
	/** The gateway's error number, when it gave one. */
	number?: number | undefined;
	type: "fatal" | "recoverable" | "business" | "warning";
	text: string;
}

/**
 * The gateway refused the message during the HTTPS session (a "transportation
 * error", TIS v5.3 section 2.6): presenter authentication failed, or the
 * envelope or its body did not parse. Such a message is deemed not delivered
 * to Companies House. It arrives with HTTP 200, so `status` is usually 200.
 */
export class CompaniesHouseGatewayError extends CompaniesHouseFilingApiError {
	readonly errors: GovTalkError[];

	constructor(status: number, errors: GovTalkError[], details: unknown) {
		const summary = errors
			.map((error) =>
				error.number === undefined
					? error.text
					: `${error.number} ${error.text}`,
			)
			.join("; ");
		super(
			`Companies House gateway refused the message (${summary})`,
			status,
			details,
		);
		this.name = "CompaniesHouseGatewayError";
		this.errors = errors;
	}

	/**
	 * True when the gateway reported error 502, which Companies House's
	 * developer guidance ties to a wrong presenter ID or authentication value
	 * (not MD5-hashed, wrong test flag, wrong method). Source: "Important
	 * information for software developers", Troubleshooting, "Reject reason:
	 * 502 Error".
	 */
	get authenticationFailed(): boolean {
		return this.errors.some((error) => error.number === 502);
	}

	/**
	 * True when the gateway reported error 504 "Too many requests submitted"
	 * (TIS v5.3 Appendix B): the presenter sent more sessions than the
	 * gateway allows (sections 1.2.5 and 1.2.10 state 2 per second; the test
	 * service has answered 504 to ten polls in ten seconds). Nothing was
	 * processed; retry later, more slowly.
	 */
	get rateLimited(): boolean {
		return this.errors.some((error) => error.number === 504);
	}
}
