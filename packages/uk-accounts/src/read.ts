import { UkIxbrlReadError } from "./errors.js";
import {
	FRC,
	NEUTRAL_MEMBERS,
	RESTATEMENT_DIMENSIONS,
	parseDisplayed,
	parseInlineDocument,
	toPence,
	type Context,
	type InlineFact,
} from "./inline.js";
import type { UkFact, UkPeriod } from "./types.js";

export interface ReadIxbrlOptions {
	/** The periods to read; a fact whose context matches neither is skipped. */
	periods: { current: UkPeriod; prior?: UkPeriod | null | undefined };
}

/** The value of a numeric fact in pence (or in units for a non-monetary one, times 100). Throws when unreadable. */
export function inlineFactPence(fact: InlineFact): number {
	const format = fact.attributes["format"];
	const decimal = parseDisplayed(fact.text, format);
	if (decimal === undefined) {
		throw new UkIxbrlReadError(
			`Cannot read ${fact.local} "${fact.text.trim()}" in format ${format ?? "(none)"}.`,
		);
	}
	const scale = Number(fact.attributes["scale"] ?? "0");
	if (!Number.isInteger(scale))
		throw new UkIxbrlReadError(
			`${fact.local} has scale ${fact.attributes["scale"]}.`,
		);
	const magnitude = toPence(decimal, scale);
	return fact.attributes["sign"] === "-" && magnitude !== 0 ? -magnitude : magnitude;
}

/**
 * Read the monetary facts of an iXBRL accounts document as `UkFact`s, the
 * way this package's input contract states them: FRC local name, explicit
 * dimensions, current or prior period by date, integer pence with the sign
 * applied. Only facts on an FRC schema in a single-currency unit, in a
 * context whose dates are exactly one of the two periods (instant at its
 * end, duration over it), are read. `OriginalRevisedDataDimension=Original`
 * is dropped as neutral; other restatement members, typed dimensions and
 * nil facts are skipped. A fact repeated with the same value is read once.
 *
 * Throws `UkIxbrlReadError` for a document that is not well-formed, a
 * number format it cannot read, or one figure tagged with two values.
 */
export function readIxbrlFacts(xhtml: string, options: ReadIxbrlOptions): UkFact[] {
	const document = parseInlineDocument(xhtml);
	const { current, prior } = options.periods;
	const periodOf = (period: Context["period"]): "current" | "prior" | undefined => {
		if (!period) return undefined;
		if ("instant" in period) {
			if (period.instant === current.end) return "current";
			if (prior && period.instant === prior.end) return "prior";
			return undefined;
		}
		if (period.start === current.start && period.end === current.end)
			return "current";
		if (prior && period.start === prior.start && period.end === prior.end)
			return "prior";
		return undefined;
	};

	const out: UkFact[] = [];
	const seen = new Map<string, UkFact>();
	for (const fact of document.facts) {
		if (fact.kind !== "nonFraction" || fact.nil) continue;
		if (!fact.uri || !FRC.test(fact.uri)) continue;
		if (!document.units.get(fact.unitRef ?? "")) continue;
		const context = document.contexts.get(fact.contextRef);
		if (!context || context.typed) continue;
		const period = periodOf(context.period);
		if (!period) continue;
		const dimensions: Record<string, string> = {};
		let restated = false;
		for (const [dimension, member] of Object.entries(context.dimensions)) {
			if (NEUTRAL_MEMBERS[dimension] === member) continue;
			if (RESTATEMENT_DIMENSIONS.has(dimension)) restated = true;
			dimensions[dimension] = member;
		}
		if (restated) continue;
		const value = inlineFactPence(fact);
		const read: UkFact = { concept: fact.local, period, value };
		if (Object.keys(dimensions).length > 0) read.dimensions = dimensions;
		const key = `${fact.local}|${Object.keys(dimensions)
			.sort()
			.map((dimension) => `${dimension}=${dimensions[dimension]}`)
			.join(",")}|${period}`;
		const before = seen.get(key);
		if (before) {
			if (before.value !== value) {
				throw new UkIxbrlReadError(
					`${fact.local} is tagged with ${before.value} and ${value} pence for the ${period} period.`,
				);
			}
			continue;
		}
		seen.set(key, read);
		out.push(read);
	}
	return out;
}
