import { toViesCountryCode, toViesNumber, parseViesVatNumber } from "./country.js";
import { ViesApiError, ViesError, ViesRefusalError } from "./errors.js";
import type { ViesVatCheck } from "./types.js";

/**
 * The subset of the WHATWG `fetch` contract this client relies on. The global
 * `fetch` satisfies it. Wrap it to add what the service knows nothing about,
 * such as a framework's response cache.
 */
export type FetchLike = (
	input: string,
	init: {
		method: "POST";
		headers: Record<string, string>;
		body: string;
		signal?: AbortSignal;
	},
) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;

export interface ViesClientOptions {
	/**
	 * Base URL of the VIES REST API. Default:
	 * `https://ec.europa.eu/taxation_customs/vies/rest-api`.
	 */
	baseUrl?: string;
	/** Custom fetch implementation. Defaults to the global `fetch`. */
	fetch?: FetchLike;
	/** Request timeout in milliseconds. Default `15000`; `0` disables it. */
	timeoutMs?: number;
}

export interface CheckVatNumberOptions {
	/**
	 * The VAT number of whoever is checking ("BE0417497106"). With it, VIES
	 * issues a consultation number (`requestIdentifier`) that proves the check
	 * was made, as a tax audit may ask.
	 */
	requester?: string;
}

const DEFAULT_BASE_URL = "https://ec.europa.eu/taxation_customs/vies/rest-api";

type Json = Record<string, unknown>;

const isRecord = (value: unknown): value is Json =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const tryParseJson = (value: string): unknown => {
	try {
		return JSON.parse(value) as unknown;
	} catch {
		return undefined;
	}
};

/** A field VIES filled, else `undefined`: it writes `---` for one it withholds. */
const text = (value: unknown): string | undefined => {
	if (typeof value !== "string") return undefined;
	const trimmed = value.trim();
	return trimmed === "" || trimmed === "---" ? undefined : trimmed;
};

/** The refusal codes of a `{ actionSucceed: false }` body, or `null`. */
const refusalCodes = (payload: unknown): string[] | null => {
	if (!isRecord(payload) || payload["actionSucceed"] !== false) return null;
	const wrappers = Array.isArray(payload["errorWrappers"])
		? payload["errorWrappers"]
		: [];
	return wrappers.flatMap((wrapper) =>
		isRecord(wrapper) && typeof wrapper["error"] === "string"
			? [wrapper["error"]]
			: [],
	);
};

/**
 * A client for VIES, the European Commission's check of EU VAT numbers: is a
 * number registered for intra-EU trade, and under which name and address.
 * No account or key is needed.
 *
 * VIES relays each check to the member state's own service, which may be down
 * or throttled; it then refuses with a {@link ViesRefusalError} whose
 * `transient` is true. The client does not retry.
 */
export class ViesClient {
	private readonly baseUrl: string;
	private readonly fetchImpl: FetchLike;
	private readonly timeoutMs: number;

	constructor(options: ViesClientOptions = {}) {
		this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
		const resolvedFetch =
			options.fetch ?? (globalThis.fetch as FetchLike | undefined);
		if (!resolvedFetch) {
			throw new ViesError(
				"No fetch implementation available; pass `fetch` in ViesClientOptions",
			);
		}
		this.fetchImpl = resolvedFetch;
		this.timeoutMs = options.timeoutMs ?? 15000;
	}

	/**
	 * Check `number` in `countryCode`'s VAT register. The country may be an ISO
	 * code or a VAT prefix (`GR` is sent as `EL`), and the number may carry
	 * separators or its own prefix.
	 *
	 * Throws {@link ViesError} without calling VIES for a country it does not
	 * cover, an empty number or a malformed requester.
	 */
	async checkVatNumber(
		countryCode: string,
		number: string,
		options: CheckVatNumberOptions = {},
	): Promise<ViesVatCheck> {
		const country = toViesCountryCode(countryCode);
		if (!country) {
			throw new ViesError(`VIES does not cover the country "${countryCode}"`);
		}
		const vatNumber = toViesNumber(country, number);
		if (!vatNumber) throw new ViesError("A VAT number is required");

		const request: Json = { countryCode: country, vatNumber };
		if (options.requester !== undefined) {
			const requester = parseViesVatNumber(options.requester);
			if (!requester) {
				throw new ViesError(
					`Not a VAT number VIES covers: requester "${options.requester}"`,
				);
			}
			request["requesterMemberStateCode"] = requester.countryCode;
			request["requesterNumber"] = requester.number;
		}

		const { status, body } = await this.post(
			`${this.baseUrl}/check-vat-number`,
			JSON.stringify(request),
		);
		const payload = tryParseJson(body);
		const codes = refusalCodes(payload);
		if (codes) throw new ViesRefusalError(status, codes, payload);
		if (status < 200 || status >= 300) {
			throw new ViesApiError(
				`VIES returned HTTP ${status}`,
				status,
				payload ?? body,
			);
		}
		if (
			!isRecord(payload) ||
			typeof payload["valid"] !== "boolean" ||
			typeof payload["vatNumber"] !== "string"
		) {
			throw new ViesApiError(
				"VIES returned an unexpected body",
				status,
				payload ?? body,
			);
		}
		const result: ViesVatCheck = {
			countryCode: toViesCountryCode(String(payload["countryCode"])) ?? country,
			vatNumber: payload["vatNumber"],
			valid: payload["valid"],
			requestDate:
				typeof payload["requestDate"] === "string"
					? payload["requestDate"]
					: "",
			raw: payload,
		};
		const requestIdentifier = text(payload["requestIdentifier"]);
		const name = text(payload["name"]);
		const address = text(payload["address"]);
		if (requestIdentifier) result.requestIdentifier = requestIdentifier;
		if (name) result.name = name;
		if (address) result.address = address;
		return result;
	}

	private async post(
		url: string,
		body: string,
	): Promise<{ status: number; body: string }> {
		const controller = this.timeoutMs > 0 ? new AbortController() : undefined;
		const timer = controller
			? setTimeout(() => controller.abort(), this.timeoutMs)
			: undefined;
		try {
			const response = await this.fetchImpl(url, {
				method: "POST",
				headers: {
					Accept: "application/json",
					"Content-Type": "application/json",
				},
				body,
				...(controller ? { signal: controller.signal } : {}),
			});
			return { status: response.status, body: await response.text() };
		} catch (error) {
			throw new ViesError(`VIES request failed: ${url}`, { cause: error });
		} finally {
			if (timer) clearTimeout(timer);
		}
	}
}
