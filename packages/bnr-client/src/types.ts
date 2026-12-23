/** An ISO 8601 calendar date, formatted `YYYY-MM-DD`. */
export type IsoDate = string;

/** The currency every BNR reference rate is quoted in. */
export const QUOTE_CURRENCY = "RON";

/** One reference rate as BNR published it. */
export interface BnrRate {
	/** ISO 4217 code of the currency being priced (`XAU` is a gram of gold). */
	currency: string;
	/** RON per 1 unit of {@link currency}: `value / multiplier`. */
	rate: number;
	/** The day BNR published the rate, in Bucharest's calendar. */
	date: IsoDate;
	/** The figure exactly as published, for {@link multiplier} units. */
	value: string;
	/** How many units {@link value} prices: 1, or 100 for HUF, JPY and others. */
	multiplier: number;
}

/** Every rate published over a date range. */
export interface BnrRateSeries {
	/** Start of the requested window, inclusive. */
	from: IsoDate;
	/** End of the requested window, inclusive. */
	to: IsoDate;
	/**
	 * Oldest first, then by currency. Days BNR did not publish (weekends,
	 * Romanian public holidays) are absent: nothing is carried forward.
	 */
	rates: BnrRate[];
}
