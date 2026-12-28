/**
 * The annual investment allowance limit for a chargeable period (CAA 2001
 * s51A), apportioned the way HMRC validates boxes 690 + 735: "Annual
 * Investment Allowance - Appendix C", CT Return Version 4.2a, section 2.
 *
 * - The limit is proportionately reduced for a period shorter than a year
 *   (s51A(6)).
 * - Daily basis: days in each part / D, where D is 366 when the period has
 *   366 days and 365 otherwise (365 when it straddles a change of limit).
 * - Monthly basis: allowed only for a period of whole calendar months (first
 *   day of a month to last day of a month), months / 12; the higher of the two
 *   bases is the limit.
 * - Each part straddling a change of limit is rounded up to the next whole
 *   pound and the parts added; otherwise the total is rounded up once.
 */
import { addDays, daysInclusive, maxDate, minDate } from "./dates.js";
import type { Pence, Period } from "./types.js";

interface AiaBand {
	from: string;
	to: string;
	/** Limit in whole pounds. */
	limit: number;
	citation: string;
}

/** AIA limits for companies since 1 April 2014 (Appendix C section 1.2). */
export const AIA_BANDS: readonly AiaBand[] = [
	{
		from: "2014-04-01",
		to: "2015-12-31",
		limit: 500_000,
		citation: "CAA 2001 s51A(5) as amended by FA 2014 Sch 2",
	},
	{
		from: "2016-01-01",
		to: "2018-12-31",
		limit: 200_000,
		citation: "CAA 2001 s51A(5) as amended by F(No.2)A 2015 s8",
	},
	{
		from: "2019-01-01",
		to: "9999-12-31",
		limit: 1_000_000,
		citation:
			"CAA 2001 s51A(5) as amended by FA 2019 s32 Sch 13, made permanent by F(No.2)A 2023 s8",
	},
];

function wholeMonths(period: Period): number | undefined {
	const [sy, sm, sd] = period.start.split("-").map(Number) as [
		number,
		number,
		number,
	];
	const next = addDays(period.end, 1);
	const [ey, em, ed] = next.split("-").map(Number) as [number, number, number];
	if (sd !== 1 || ed !== 1) return undefined;
	return (ey - sy) * 12 + (em - sm);
}

function monthsBetween(start: string, end: string): number {
	return wholeMonths({ start, end }) ?? 0;
}

/** Ceiling of a / b for positive integers. */
const ceilDiv = (a: number, b: number): number => Math.floor((a + b - 1) / b);

/** The maximum AIA for the period, in pence (whole pounds). */
export function aiaLimit(period: Period): Pence {
	if (period.start < "2014-04-01")
		throw new RangeError("AIA limits before 1 April 2014 are not tabulated");
	const days = daysInclusive(period.start, period.end);
	const parts = AIA_BANDS.filter(
		(b) => b.from <= period.end && b.to >= period.start,
	).map((b) => {
		const start = maxDate(b.from, period.start);
		const end = minDate(b.to, period.end);
		return { limit: b.limit, start, end, days: daysInclusive(start, end) };
	});
	const straddles = parts.length > 1;
	const d = !straddles && days === 366 ? 366 : 365;
	// Daily basis.
	const daily = straddles
		? parts.reduce((total, p) => total + ceilDiv(p.limit * p.days, d), 0)
		: ceilDiv(
				parts.reduce((t, p) => t + p.limit * p.days, 0),
				d,
			);
	let limit = daily;
	// Monthly basis, whole calendar months only.
	const months = wholeMonths(period);
	if (months !== undefined) {
		const monthly = straddles
			? parts.reduce(
					(total, p) =>
						total + ceilDiv(p.limit * monthsBetween(p.start, p.end), 12),
					0,
				)
			: ceilDiv(
					parts.reduce(
						(t, p) => t + p.limit * monthsBetween(p.start, p.end),
						0,
					),
					12,
				);
		limit = Math.max(limit, monthly);
	}
	return limit * 100;
}
