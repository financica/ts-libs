import { BrregApiError, BrregError } from "./errors.js";
import {
	isValidOrganisationNumber,
	normalizeOrganisationNumber,
} from "./organisation-number.js";
import { parseBrregDeletedEntity, parseBrregEntity } from "./parse.js";
import type { BrregDeletedEntity, BrregEntity } from "./types.js";

/**
 * The subset of the WHATWG `fetch` contract this client relies on. The global
 * `fetch` satisfies it. Wrap it to add what the service knows nothing about,
 * such as a framework's response cache.
 */
export type FetchLike = (
	input: string,
	init: {
		method: "GET";
		headers: Record<string, string>;
		signal?: AbortSignal;
	},
) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;

export interface BrregClientOptions {
	/** Base URL of the open data API. Default: `https://data.brreg.no`. */
	baseUrl?: string;
	/** Custom fetch implementation. Defaults to the global `fetch`. */
	fetch?: FetchLike;
	/** Request timeout in milliseconds. Default `15000`; `0` disables it. */
	timeoutMs?: number;
}

const DEFAULT_BASE_URL = "https://data.brreg.no";
const ENTITY_PATH = "/enhetsregisteret/api/enheter";

const tryParseJson = (value: string): unknown => {
	try {
		return JSON.parse(value) as unknown;
	} catch {
		return undefined;
	}
};

/**
 * A client for the Brønnøysund Register Centre's open data API: entities on
 * Norway's Central Coordinating Register (Enhetsregisteret) by organisation
 * number. No account or key is needed.
 */
export class BrregClient {
	private readonly baseUrl: string;
	private readonly fetchImpl: FetchLike;
	private readonly timeoutMs: number;

	constructor(options: BrregClientOptions = {}) {
		this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
		const resolvedFetch =
			options.fetch ?? (globalThis.fetch as FetchLike | undefined);
		if (!resolvedFetch) {
			throw new BrregError(
				"No fetch implementation available; pass `fetch` in BrregClientOptions",
			);
		}
		this.fetchImpl = resolvedFetch;
		this.timeoutMs = options.timeoutMs ?? 15000;
	}

	/**
	 * The entity with this organisation number: a {@link BrregEntity}, a
	 * {@link BrregDeletedEntity} when it has been struck off, or `null` when the
	 * register has never known it.
	 *
	 * Throws {@link BrregError} for a malformed number without calling the
	 * register.
	 */
	async getEntity(
		organisationNumber: string | number,
	): Promise<BrregEntity | BrregDeletedEntity | null> {
		const number = normalizeOrganisationNumber(organisationNumber);
		if (!isValidOrganisationNumber(number)) {
			throw new BrregError(
				`Not a valid organisation number: "${organisationNumber}"`,
			);
		}
		const url = `${this.baseUrl}${ENTITY_PATH}/${number}`;
		const { status, body } = await this.get(url);
		if (status === 404) return null;

		const payload = tryParseJson(body);
		const entity =
			status === 410
				? parseBrregDeletedEntity(payload)
				: status >= 200 && status < 300
					? parseBrregEntity(payload)
					: null;
		if (!entity) {
			throw new BrregApiError(
				(status >= 200 && status < 300) || status === 410
					? "The register returned an unexpected body"
					: `The register returned HTTP ${status}`,
				status,
				payload ?? body,
			);
		}
		return entity;
	}

	private async get(url: string): Promise<{ status: number; body: string }> {
		const controller = this.timeoutMs > 0 ? new AbortController() : undefined;
		const timer = controller
			? setTimeout(() => controller.abort(), this.timeoutMs)
			: undefined;
		try {
			const response = await this.fetchImpl(url, {
				method: "GET",
				headers: { Accept: "application/json" },
				...(controller ? { signal: controller.signal } : {}),
			});
			return { status: response.status, body: await response.text() };
		} catch (error) {
			throw new BrregError(`Register request failed: ${url}`, { cause: error });
		} finally {
			if (timer) clearTimeout(timer);
		}
	}
}
