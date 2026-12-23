import { isValidCui, normalizeCui } from "./cui.js";
import { AnafApiError, AnafError } from "./errors.js";
import { parseAnafTaxpayer } from "./parse.js";
import type { AnafTaxpayer, AnafTaxpayerLookup, IsoDate } from "./types.js";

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

export interface AnafClientOptions {
	/** Base URL of the public web services. Default: `https://webservicesp.anaf.ro`. */
	baseUrl?: string;
	/** Custom fetch implementation. Defaults to the global `fetch`. */
	fetch?: FetchLike;
	/** Request timeout in milliseconds. Default `15000`; `0` disables it. */
	timeoutMs?: number;
}

const DEFAULT_BASE_URL = "https://webservicesp.anaf.ro";
const TAXPAYER_PATH = "/api/PlatitorTvaRest/v9/tva";
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** The most CUIs the taxpayer service takes in one request. */
export const MAX_CUIS_PER_REQUEST = 100;

/** Bucharest's calendar date: the service answers as of a day, in its own. */
const todayInBucharest = (): IsoDate =>
	new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Bucharest" }).format(
		new Date(),
	);

const tryParseJson = (value: string): unknown => {
	try {
		return JSON.parse(value) as unknown;
	} catch {
		return undefined;
	}
};

/**
 * A client for ANAF's public taxpayer service (`PlatitorTvaRest`, version 9):
 * who a CUI is, where it is registered, and its VAT, VAT-on-cash, inactivity
 * and split-payment status on a given day. No account or key is needed.
 *
 * ANAF allows one request a second. The client does not pace requests:
 * batch CUIs through {@link lookupTaxpayers} and space the calls yourself.
 */
export class AnafClient {
	private readonly baseUrl: string;
	private readonly fetchImpl: FetchLike;
	private readonly timeoutMs: number;

	constructor(options: AnafClientOptions = {}) {
		this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
		const resolvedFetch =
			options.fetch ?? (globalThis.fetch as FetchLike | undefined);
		if (!resolvedFetch) {
			throw new AnafError(
				"No fetch implementation available; pass `fetch` in AnafClientOptions",
			);
		}
		this.fetchImpl = resolvedFetch;
		this.timeoutMs = options.timeoutMs ?? 15000;
	}

	/**
	 * Look up to {@link MAX_CUIS_PER_REQUEST} taxpayers up in one request, as of
	 * `date` (today in Bucharest by default). A CUI the register does not know
	 * comes back in `notFound`, not as an error.
	 *
	 * Throws {@link AnafError} for a malformed CUI or date, or too many CUIs,
	 * without calling the service.
	 */
	async lookupTaxpayers(
		cuis: readonly (string | number)[],
		date: Date | IsoDate = todayInBucharest(),
	): Promise<AnafTaxpayerLookup> {
		const asOf = normalizeDate(date);
		const wanted = [...new Set(cuis.map(normalizeCui))];
		const invalid = wanted.find((cui) => !isValidCui(cui));
		if (invalid !== undefined) {
			throw new AnafError(`Not a valid CUI: "${invalid}"`);
		}
		if (wanted.length > MAX_CUIS_PER_REQUEST) {
			throw new AnafError(
				`ANAF takes at most ${MAX_CUIS_PER_REQUEST} CUIs per request; got ${wanted.length}`,
			);
		}
		if (wanted.length === 0) return { found: [], notFound: [] };

		const { status, body } = await this.post(
			`${this.baseUrl}${TAXPAYER_PATH}`,
			JSON.stringify(wanted.map((cui) => ({ cui: Number(cui), data: asOf }))),
		);
		const payload = tryParseJson(body);
		if (
			typeof payload !== "object" ||
			payload === null ||
			!Array.isArray((payload as { found?: unknown }).found)
		) {
			throw new AnafApiError(
				"ANAF taxpayer service returned an unexpected body",
				status,
				payload ?? body,
			);
		}
		const { found, notFound } = payload as { found: unknown[]; notFound?: unknown };
		return {
			found: found
				.map(parseAnafTaxpayer)
				.filter((taxpayer): taxpayer is AnafTaxpayer => taxpayer !== null),
			notFound: (Array.isArray(notFound) ? notFound : []).map((cui) =>
				normalizeCui(String(cui)),
			),
		};
	}

	/** One taxpayer as of `date`, or `null` when the register does not know it. */
	async lookupTaxpayer(
		cui: string | number,
		date?: Date | IsoDate,
	): Promise<AnafTaxpayer | null> {
		const { found } = await this.lookupTaxpayers([cui], date);
		return found[0] ?? null;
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
			const text = await response.text();
			if (!response.ok) {
				throw new AnafApiError(
					`ANAF taxpayer service returned HTTP ${response.status}`,
					response.status,
					tryParseJson(text) ?? text,
				);
			}
			return { status: response.status, body: text };
		} catch (error) {
			if (error instanceof AnafError) throw error;
			throw new AnafError(`ANAF taxpayer service request failed: ${url}`, {
				cause: error,
			});
		} finally {
			if (timer) clearTimeout(timer);
		}
	}
}

const normalizeDate = (date: Date | IsoDate): IsoDate => {
	if (date instanceof Date) {
		if (Number.isNaN(date.getTime())) {
			throw new AnafError("Invalid Date passed for the lookup date");
		}
		return date.toISOString().slice(0, 10);
	}
	if (!DATE_RE.test(date)) {
		throw new AnafError(`Invalid date "${date}"; expected YYYY-MM-DD`);
	}
	return date;
};
