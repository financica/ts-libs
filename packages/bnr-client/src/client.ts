import { BnrApiError, BnrError } from "./errors.js";
import { parseBnrRates } from "./parse.js";
import type { BnrRate, BnrRateSeries, IsoDate } from "./types.js";

/**
 * The subset of the WHATWG `fetch` contract this client relies on. The global
 * `fetch` satisfies it.
 */
export type FetchLike = (
	input: string,
	init?: { headers?: Record<string, string>; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;

export interface BnrClientOptions {
	/** Base URL of the feed. Default: `https://curs.bnr.ro`. */
	baseUrl?: string;
	/** Custom fetch implementation. Defaults to the global `fetch`. */
	fetch?: FetchLike;
	/** Request timeout in milliseconds. Default `15000`; `0` disables it. */
	timeoutMs?: number;
	/** Today's date in Bucharest, for tests. Defaults to the clock. */
	today?: () => IsoDate;
}

const DEFAULT_BASE_URL = "https://curs.bnr.ro";
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** The first year BNR serves a year file for. */
export const FIRST_YEAR = 2005;

/**
 * The ten-day file holds the last ten publication days, which always reach
 * back at least this many calendar days.
 */
const TEN_DAY_FILE_REACH = 10;

const todayInBucharest = (): IsoDate =>
	new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Bucharest" }).format(
		new Date(),
	);

const shiftDays = (date: IsoDate, days: number): IsoDate => {
	const parsed = new Date(`${date}T00:00:00Z`);
	parsed.setUTCDate(parsed.getUTCDate() + days);
	return parsed.toISOString().slice(0, 10);
};

const byDateThenCurrency = (left: BnrRate, right: BnrRate) =>
	left.date.localeCompare(right.date) || left.currency.localeCompare(right.currency);

/**
 * A client for the National Bank of Romania's reference exchange rates, read
 * from the public XML feed at `curs.bnr.ro`.
 *
 * Every rate is RON per unit of a foreign currency, dated by the banking day
 * BNR published it (around 13:00 Bucharest time). The client reports that
 * calendar as it is: it never substitutes one day's rate for another's.
 */
export class BnrClient {
	private readonly baseUrl: string;
	private readonly fetchImpl: FetchLike;
	private readonly timeoutMs: number;
	private readonly today: () => IsoDate;
	/** Year files of years that are over never change. */
	private readonly closedYears = new Map<number, BnrRate[]>();

	constructor(options: BnrClientOptions = {}) {
		this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
		const resolvedFetch =
			options.fetch ?? (globalThis.fetch as FetchLike | undefined);
		if (!resolvedFetch) {
			throw new BnrError(
				"No fetch implementation available; pass `fetch` in BnrClientOptions",
			);
		}
		this.fetchImpl = resolvedFetch;
		this.timeoutMs = options.timeoutMs ?? 15000;
		this.today = options.today ?? todayInBucharest;
	}

	/** The most recent publication: one rate per currency, by currency. */
	async getLatest(): Promise<BnrRate[]> {
		const rates = await this.read("/nbrfxrates.xml");
		return rates.sort(byDateThenCurrency);
	}

	/** Every rate of one calendar year, oldest first. */
	async getYear(year: number): Promise<BnrRate[]> {
		if (!Number.isInteger(year) || year < FIRST_YEAR) {
			throw new BnrError(`BNR serves year files from ${FIRST_YEAR}; got ${year}`);
		}
		const cached = this.closedYears.get(year);
		if (cached) return [...cached];
		const rates = (await this.read(`/files/xml/years/nbrfxrates${year}.xml`)).sort(
			byDateThenCurrency,
		);
		if (year < Number(this.today().slice(0, 4))) this.closedYears.set(year, rates);
		return [...rates];
	}

	/**
	 * Every rate published between `from` and `to` inclusive, oldest first.
	 * A window inside the last ten days costs one small request; anything
	 * older costs one year file per calendar year it touches.
	 *
	 * Pass `currencies` to keep only those. A window that starts after today
	 * has no rates and costs no request.
	 */
	async getSeries(
		from: Date | IsoDate,
		to: Date | IsoDate,
		currencies?: readonly string[],
	): Promise<BnrRateSeries> {
		const start = normalizeDate(from);
		const end = normalizeDate(to);
		if (start > end) {
			throw new BnrError(`Invalid range: "${start}" is after "${end}"`);
		}
		const today = this.today();
		const wanted = currencies ? new Set(currencies) : null;
		if (start > today || wanted?.size === 0) {
			return { from: start, to: end, rates: [] };
		}

		let rates: BnrRate[];
		if (start >= shiftDays(today, -TEN_DAY_FILE_REACH)) {
			rates = await this.read("/nbrfxrates10days.xml");
		} else {
			const firstYear = Math.max(Number(start.slice(0, 4)), FIRST_YEAR);
			const lastYear = Number((end < today ? end : today).slice(0, 4));
			const years = Array.from(
				{ length: lastYear - firstYear + 1 },
				(_, index) => firstYear + index,
			);
			rates = (await Promise.all(years.map((year) => this.getYear(year)))).flat();
		}
		return {
			from: start,
			to: end,
			rates: rates
				.filter(
					(rate) =>
						rate.date >= start &&
						rate.date <= end &&
						(!wanted || wanted.has(rate.currency)),
				)
				.sort(byDateThenCurrency),
		};
	}

	private async read(path: string): Promise<BnrRate[]> {
		const url = `${this.baseUrl}${path}`;
		const rates = parseBnrRates(await this.get(url));
		if (!rates) throw new BnrError(`Not a BNR rate feed: ${url}`);
		return rates;
	}

	private async get(url: string): Promise<string> {
		const controller = this.timeoutMs > 0 ? new AbortController() : undefined;
		const timer = controller
			? setTimeout(() => controller.abort(), this.timeoutMs)
			: undefined;
		try {
			const response = await this.fetchImpl(url, {
				headers: { Accept: "application/xml, text/xml" },
				...(controller ? { signal: controller.signal } : {}),
			});
			const body = await response.text();
			if (!response.ok) throw new BnrApiError(response.status, body);
			return body;
		} catch (error) {
			if (error instanceof BnrError) throw error;
			throw new BnrError(`BNR rate feed request failed: ${url}`, {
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
			throw new BnrError("Invalid Date passed for the rate date");
		}
		return date.toISOString().slice(0, 10);
	}
	if (!DATE_RE.test(date)) {
		throw new BnrError(`Invalid date "${date}"; expected YYYY-MM-DD`);
	}
	return date;
};
