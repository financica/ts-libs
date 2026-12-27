import { BnrParseError } from "./errors.js";
import type { BnrRate } from "./types.js";

const DATA_SET = /<DataSet\b[^>]*\bxmlns="https?:\/\/www\.bnr\.ro\/xsd"/;
const CUBE = /<Cube\b([^>]*)>([\s\S]*?)<\/Cube>/g;
const RATE = /<Rate\b([^>]*)>([^<]*)<\/Rate>/g;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DECIMAL = /^\d+(?:\.\d+)?$/;
// What a year file carries on the days before BNR began quoting a currency.
const NOT_QUOTED = "-";

const attribute = (attributes: string, name: string): string | undefined =>
	new RegExp(`\\b${name}="([^"]*)"`).exec(attributes)?.[1];

/**
 * `value / multiplier` without binary noise: both are short decimals, so the
 * quotient is rounded to the digits the division can actually carry.
 */
const perUnit = (value: string, multiplier: number): number =>
	multiplier === 1 ? Number(value) : Number((Number(value) / multiplier).toFixed(10));

/**
 * Read a BNR reference-rate document (`nbrfxrates.xml`, the ten-day file or a
 * year file) into one {@link BnrRate} per currency and day, in document order.
 *
 * Returns `null` when the text is not a BNR rate `DataSet`. Throws
 * {@link BnrParseError} when it is one but a day or a rate cannot be read.
 */
export const parseBnrRates = (xml: string): BnrRate[] | null => {
	if (!DATA_SET.test(xml)) return null;

	const rates: BnrRate[] = [];
	for (const cube of xml.matchAll(CUBE)) {
		const date = attribute(cube[1] ?? "", "date");
		if (!date || !DATE.test(date)) {
			throw new BnrParseError(
				`BNR feed: a Cube has no valid date ("${date ?? ""}")`,
			);
		}
		for (const entry of (cube[2] ?? "").matchAll(RATE)) {
			const attributes = entry[1] ?? "";
			const currency = attribute(attributes, "currency");
			const value = (entry[2] ?? "").trim();
			const multiplier = Number(attribute(attributes, "multiplier") ?? "1");
			if (!currency || !/^[A-Z]{3}$/.test(currency)) {
				throw new BnrParseError(`BNR feed: a Rate on ${date} has no currency`);
			}
			if (value === NOT_QUOTED) continue;
			if (
				!DECIMAL.test(value) ||
				!Number.isInteger(multiplier) ||
				multiplier < 1
			) {
				throw new BnrParseError(
					`BNR feed: unreadable ${currency} rate on ${date} ("${value}", multiplier ${attribute(attributes, "multiplier") ?? "1"})`,
				);
			}
			rates.push({
				currency,
				rate: perUnit(value, multiplier),
				date,
				value,
				multiplier,
			});
		}
	}
	return rates;
};
