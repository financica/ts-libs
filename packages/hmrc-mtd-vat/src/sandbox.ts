import {
	type AccessTokenSource,
	ACCEPT_V1,
	apiBaseUrl,
	type HttpOptions,
	isRecord,
	type Json,
	resolveToken,
	send,
	ShapeReader,
} from "./http.js";

/**
 * Application-restricted APIs used to test against HMRC's sandbox: Create
 * Test User 1.0
 * (https://developer.service.hmrc.gov.uk/api-documentation/docs/api/service/api-platform-test-user/1.0)
 * and Test Fraud Prevention Headers 1.0
 * (https://developer.service.hmrc.gov.uk/api-documentation/docs/api/service/txm-fph-validator-api/1.0).
 * Both need the application subscribed to them in the Developer Hub, and an
 * application token (`clientCredentialsToken`).
 */
export interface HmrcSandboxClientOptions extends HttpOptions {
	/** An application token from the client-credentials grant. */
	accessToken: AccessTokenSource;
}

/** A sandbox organisation and the Government Gateway sign-in that reaches it. */
export interface TestOrganisation {
	/** Government Gateway user ID for the OAuth sign-in page. */
	userId: string;
	password: string;
	userFullName: string | undefined;
	emailAddress: string | undefined;
	organisationName: string | undefined;
	/** Present when created with `mtd-vat` (or the legacy `submit-vat-returns`). */
	vrn: string | undefined;
	/** The whole response: other identifiers (CT UTR, CRN, EMPREF) by service. */
	raw: Json;
}

export type FraudHeadersOutcome =
	| "VALID_HEADERS"
	| "INVALID_HEADERS"
	| "POTENTIALLY_INVALID_HEADERS"
	| "NO_HEADERS";

export interface FraudHeadersFinding {
	code: string;
	message: string;
	headers: string[];
}

export interface FraudHeadersValidation {
	/** The specification version HMRC checked against. */
	specVersion: string;
	code: FraudHeadersOutcome | undefined;
	message: string;
	errors: FraudHeadersFinding[];
	warnings: FraudHeadersFinding[];
}

export interface FraudHeadersFeedbackRequest {
	path: string;
	method: string;
	requestTimestamp: string;
	code: string;
	headers: {
		header: string;
		value: string | undefined;
		code: string;
		errors: string[];
		warnings: string[];
	}[];
}

export class HmrcSandboxClient {
	readonly #options: HmrcSandboxClientOptions;

	constructor(options: HmrcSandboxClientOptions) {
		this.#options = options;
	}

	async #call(
		method: "GET" | "POST",
		path: string,
		extra: Record<string, string> = {},
		body?: string,
	) {
		return send(this.#options, `${apiBaseUrl(this.#options)}${path}`, {
			method,
			headers: {
				...extra,
				Accept: ACCEPT_V1,
				Authorization: `Bearer ${await resolveToken(this.#options.accessToken)}`,
				...(body !== undefined ? { "Content-Type": "application/json" } : {}),
			},
			...(body !== undefined ? { body } : {}),
		});
	}

	/**
	 * Creates a sandbox organisation test user. `mtd-vat` gives it a VRN with
	 * the HMRC-MTD-VAT enrolment the VAT (MTD) API checks; `submit-vat-returns`
	 * is the pre-MTD VAT online enrolment, whose VRN the VAT (MTD) API refuses
	 * with 403 CLIENT_OR_AGENT_NOT_AUTHORISED (service keys from
	 * `GET /create-test-user/services`). HMRC deletes test users not used for
	 * 3 months.
	 */
	async createTestOrganisation(
		serviceNames: readonly string[] = ["mtd-vat"],
	): Promise<TestOrganisation> {
		const { status, body } = await this.#call(
			"POST",
			"/create-test-user/organisations",
			{},
			JSON.stringify({ serviceNames }),
		);
		const read = new ShapeReader("test user", status, body);
		const json = read.record(body, "body");
		const org = isRecord(json["organisationDetails"])
			? json["organisationDetails"]
			: {};
		return {
			userId: read.string(json["userId"], "userId"),
			password: read.string(json["password"], "password"),
			userFullName: read.optionalString(json["userFullName"], "userFullName"),
			emailAddress: read.optionalString(json["emailAddress"], "emailAddress"),
			organisationName: read.optionalString(
				org["name"],
				"organisationDetails.name",
			),
			vrn: read.optionalString(json["vrn"], "vrn"),
			raw: json,
		};
	}

	/** The services a test user can be enrolled in, by user type. */
	async listTestUserServices(): Promise<unknown> {
		return (await this.#call("GET", "/create-test-user/services")).body;
	}

	/**
	 * Sends the headers to HMRC's validator, which checks them against the
	 * current specification without calling any tax API.
	 */
	async validateFraudPreventionHeaders(
		headers: Record<string, string>,
	): Promise<FraudHeadersValidation> {
		const { status, body } = await this.#call(
			"GET",
			"/test/fraud-prevention-headers/validate",
			headers,
		);
		const read = new ShapeReader("fraud header validation", status, body);
		const json = read.record(body, "body");
		const findings = (value: unknown, at: string): FraudHeadersFinding[] =>
			value === undefined
				? []
				: read.array(value, at).map((item, i) => {
						const f = read.record(item, `${at}[${i}]`);
						return {
							code: read.string(f["code"], `${at}.code`),
							message: read.string(f["message"], `${at}.message`),
							headers: read
								.array(f["headers"] ?? [], `${at}.headers`)
								.map(String),
						};
					});
		const code = json["code"];
		return {
			specVersion: read.string(json["specVersion"], "specVersion"),
			code: (
				[
					"VALID_HEADERS",
					"INVALID_HEADERS",
					"POTENTIALLY_INVALID_HEADERS",
					"NO_HEADERS",
				] as const
			).find((c) => c === code),
			message: read.string(json["message"], "message"),
			errors: findings(json["errors"], "errors"),
			warnings: findings(json["warnings"], "warnings"),
		};
	}

	/**
	 * HMRC's feedback on the headers of the latest sandbox call to each
	 * endpoint of an API (`vat-mtd` for VAT (MTD)).
	 */
	async getFraudPreventionFeedback(
		api = "vat-mtd",
		connectionMethod: string | null | undefined = "WEB_APP_VIA_SERVER",
	): Promise<FraudHeadersFeedbackRequest[]> {
		const qs = connectionMethod
			? `?${new URLSearchParams({ connectionMethod }).toString()}`
			: "";
		const { status, body } = await this.#call(
			"GET",
			`/test/fraud-prevention-headers/${encodeURIComponent(api)}/validation-feedback${qs}`,
		);
		const read = new ShapeReader("fraud header feedback", status, body);
		return read
			.array(read.record(body, "body")["requests"], "requests")
			.map((item, i) => {
				const r = read.record(item, `requests[${i}]`);
				return {
					path: read.string(r["path"], "path"),
					method: read.string(r["method"], "method"),
					requestTimestamp: read.string(
						r["requestTimestamp"],
						"requestTimestamp",
					),
					code: read.string(r["code"], "code"),
					headers: read.array(r["headers"] ?? [], "headers").map((h, j) => {
						const header = read.record(h, `headers[${j}]`);
						return {
							header: read.string(header["header"], "header"),
							value: read.optionalString(header["value"], "value"),
							code: read.string(header["code"], "code"),
							errors: read
								.array(header["errors"] ?? [], "errors")
								.map(String),
							warnings: read
								.array(header["warnings"] ?? [], "warnings")
								.map(String),
						};
					}),
				};
			});
	}
}
