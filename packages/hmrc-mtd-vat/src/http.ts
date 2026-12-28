import { HmrcApiError, HmrcError, type HmrcFieldError } from "./errors.js";

/**
 * HMRC's two environments. The API host serves the APIs and the token
 * endpoint; the authorisation page is on the tax service host
 * (https://developer.service.hmrc.gov.uk/api-documentation/docs/authorisation/user-restricted-endpoints).
 */
export const HMRC_ENVIRONMENTS = {
	sandbox: {
		apiBaseUrl: "https://test-api.service.hmrc.gov.uk",
		authorizeUrl: "https://test-www.tax.service.gov.uk/oauth/authorize",
	},
	production: {
		apiBaseUrl: "https://api.service.hmrc.gov.uk",
		authorizeUrl: "https://www.tax.service.gov.uk/oauth/authorize",
	},
} as const;

export type HmrcEnvironment = keyof typeof HMRC_ENVIRONMENTS;

/**
 * The subset of the WHATWG `fetch` contract this package relies on. The
 * global `fetch` satisfies it.
 */
export type FetchLike = (
	input: string,
	init: {
		method: "GET" | "POST";
		headers: Record<string, string>;
		body?: string;
		signal?: AbortSignal;
	},
) => Promise<{
	ok: boolean;
	status: number;
	headers: { get: (name: string) => string | null };
	text: () => Promise<string>;
}>;

/** A bearer token, or a function that returns a current one. */
export type AccessTokenSource = string | (() => string | Promise<string>);

export interface HttpOptions {
	/** Which HMRC environment to call. Default `"sandbox"`. */
	environment?: HmrcEnvironment;
	/** Overrides the environment's API host (a proxy, a stub server). */
	baseUrl?: string;
	/** Custom fetch implementation. Defaults to the global `fetch`. */
	fetch?: FetchLike;
	/** Request timeout in milliseconds. Default `30000`; `0` disables it. */
	timeoutMs?: number;
}

/** Media type that selects version 1.0 of an HMRC API. */
export const ACCEPT_V1 = "application/vnd.hmrc.1.0+json";

export type Json = Record<string, unknown>;

export const isRecord = (value: unknown): value is Json =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const tryParseJson = (value: string): unknown => {
	try {
		return JSON.parse(value) as unknown;
	} catch {
		return undefined;
	}
};

const fieldErrors = (value: unknown): HmrcFieldError[] =>
	Array.isArray(value)
		? value.flatMap((item) =>
				isRecord(item) &&
				typeof item["code"] === "string" &&
				typeof item["message"] === "string"
					? [
							{
								code: item["code"],
								message: item["message"],
								path:
									typeof item["path"] === "string"
										? item["path"]
										: "",
							},
						]
					: [],
			)
		: [];

/** Builds the `HmrcApiError` for a non-2xx answer, API or OAuth. */
const apiError = (
	status: number,
	text: string,
	correlationId: string | undefined,
): HmrcApiError => {
	const body = tryParseJson(text);
	const details = body ?? text;
	if (!isRecord(body)) {
		return new HmrcApiError(`HMRC answered ${status}`, status, details, {
			correlationId,
		});
	}
	// API errors carry `code`/`message`; the OAuth endpoints `error` and
	// `error_description`.
	const code =
		typeof body["code"] === "string"
			? body["code"]
			: typeof body["error"] === "string"
				? body["error"]
				: undefined;
	const message =
		typeof body["message"] === "string"
			? body["message"]
			: typeof body["error_description"] === "string"
				? body["error_description"]
				: undefined;
	const errors = fieldErrors(body["errors"]);
	const summary = [code, message, ...errors.map((e) => `${e.path} ${e.code}`)]
		.filter(Boolean)
		.join(", ");
	return new HmrcApiError(
		`HMRC answered ${status}${summary ? ` (${summary})` : ""}`,
		status,
		details,
		{ code, errors, correlationId },
	);
};

export interface HttpResult {
	status: number;
	body: unknown;
	headers: { get: (name: string) => string | null };
}

/** Sends one request and returns the parsed JSON, or throws. */
export const send = async (
	options: HttpOptions,
	url: string,
	init: { method: "GET" | "POST"; headers: Record<string, string>; body?: string },
): Promise<HttpResult> => {
	const fetchImpl: FetchLike = options.fetch ?? fetch;
	const timeoutMs = options.timeoutMs ?? 30_000;
	const signal = timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : undefined;
	let response: Awaited<ReturnType<FetchLike>>;
	let text: string;
	try {
		response = await fetchImpl(url, {
			...init,
			...(signal ? { signal } : {}),
		});
		text = await response.text();
	} catch (error) {
		throw new HmrcError(`Request to HMRC failed: ${init.method} ${url}`, {
			cause: error,
		});
	}
	const correlationId = response.headers.get("x-correlationid") ?? undefined;
	if (!response.ok) throw apiError(response.status, text, correlationId);
	const body = text === "" ? undefined : tryParseJson(text);
	if (text !== "" && body === undefined) {
		throw new HmrcApiError(
			`HMRC answered ${response.status} with a body that is not JSON`,
			response.status,
			text,
			{ correlationId },
		);
	}
	return { status: response.status, body, headers: response.headers };
};

export const resolveToken = async (source: AccessTokenSource) =>
	typeof source === "function" ? await source() : source;

export const apiBaseUrl = (options: HttpOptions) =>
	(
		options.baseUrl ??
		HMRC_ENVIRONMENTS[options.environment ?? "sandbox"].apiBaseUrl
	).replace(/\/+$/, "");

/** Reads a 2xx body field that must be present; an absent one is HMRC's bug. */
export class ShapeReader {
	constructor(
		private readonly what: string,
		private readonly status: number,
		private readonly body: unknown,
	) {}

	fail(detail: string): never {
		throw new HmrcApiError(
			`HMRC answered ${this.status} with a ${this.what} that is not the documented shape (${detail})`,
			this.status,
			this.body,
		);
	}

	record(value: unknown, at: string): Json {
		return isRecord(value) ? value : this.fail(`${at} is not an object`);
	}

	array(value: unknown, at: string): unknown[] {
		return Array.isArray(value) ? value : this.fail(`${at} is not an array`);
	}

	string(value: unknown, at: string): string {
		return typeof value === "string" ? value : this.fail(`${at} is not a string`);
	}

	number(value: unknown, at: string): number {
		return typeof value === "number" && Number.isFinite(value)
			? value
			: this.fail(`${at} is not a number`);
	}

	/** Pounds on the wire to integer pence; refuses sub-penny values. */
	pence(value: unknown, at: string): number {
		const pounds = this.number(value, at);
		const pence = Math.round(pounds * 100);
		if (Math.abs(pounds * 100 - pence) > 1e-6 || !Number.isSafeInteger(pence)) {
			this.fail(`${at} is not a whole number of pence`);
		}
		return pence;
	}

	optionalString(value: unknown, at: string): string | undefined {
		return value === undefined || value === null
			? undefined
			: this.string(value, at);
	}

	optionalPence(value: unknown, at: string): number | undefined {
		return value === undefined || value === null
			? undefined
			: this.pence(value, at);
	}

	optionalNumber(value: unknown, at: string): number | undefined {
		return value === undefined || value === null
			? undefined
			: this.number(value, at);
	}
}
