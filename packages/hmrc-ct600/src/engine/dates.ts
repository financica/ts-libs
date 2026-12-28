/**
 * Calendar arithmetic on ISO dates, in whole days, with no time zones: every
 * date is a UTC day number.
 */
import { Ct600InputError } from "../errors.js";
import type { IsoDate } from "./types.js";

const DAY_MS = 86_400_000;
const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Days since 1970-01-01 for an ISO date; throws on anything not a real calendar date. */
export function dayNumber(date: IsoDate): number {
	const m = ISO.exec(date);
	if (!m) throw new Ct600InputError(`not an ISO date: ${date}`);
	const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
	const ms = Date.UTC(y, mo - 1, d);
	const check = new Date(ms);
	if (
		check.getUTCFullYear() !== y ||
		check.getUTCMonth() !== mo - 1 ||
		check.getUTCDate() !== d
	) {
		throw new Ct600InputError(`not a calendar date: ${date}`);
	}
	return ms / DAY_MS;
}

export function fromDayNumber(day: number): IsoDate {
	return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

export function addDays(date: IsoDate, days: number): IsoDate {
	return fromDayNumber(dayNumber(date) + days);
}

/** Number of days from `start` to `end`, both included. */
export function daysInclusive(start: IsoDate, end: IsoDate): number {
	return dayNumber(end) - dayNumber(start) + 1;
}

function parts(date: IsoDate): [number, number, number] {
	dayNumber(date);
	return [
		Number(date.slice(0, 4)),
		Number(date.slice(5, 7)),
		Number(date.slice(8, 10)),
	];
}

function lastDayOfMonth(year: number, month: number): number {
	return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function iso(year: number, month: number, day: number): IsoDate {
	return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * The last day of a period of `months` months beginning on `start`. A period
 * of months ends the day before the corresponding date; where the month has no
 * corresponding date (a period starting 31 January), it ends on the last day of
 * the month (the corresponding date rule, Dodds v Walker [1980] 1 WLR 1061).
 */
export function endOfMonthsFrom(start: IsoDate, months: number): IsoDate {
	const [y, m, d] = parts(start);
	const total = m - 1 + months;
	const ty = y + Math.floor(total / 12);
	const tm = (total % 12) + 1;
	if (d > lastDayOfMonth(ty, tm)) return iso(ty, tm, lastDayOfMonth(ty, tm));
	return addDays(iso(ty, tm, d), -1);
}

/**
 * The day on which a period of `months` months running from the end of `date`
 * expires. A date that is the last day of its month maps to the last day of
 * the target month (Dodds v Walker), so nine months after 28 February 2025
 * expire on 30 November 2025.
 */
export function monthsAfter(date: IsoDate, months: number): IsoDate {
	const [y, m, d] = parts(date);
	const total = m - 1 + months;
	const ty = y + Math.floor(total / 12);
	const tm = (total % 12) + 1;
	const last = lastDayOfMonth(ty, tm);
	if (d === lastDayOfMonth(y, m) || d > last) return iso(ty, tm, last);
	return iso(ty, tm, d);
}

/** The financial year a date falls in, named by the year it starts (FY2025 runs 1 April 2025 to 31 March 2026; CTA 2010 s1119). */
export function financialYearOf(date: IsoDate): number {
	const [y, m] = parts(date);
	return m >= 4 ? y : y - 1;
}

export function financialYearStart(fy: number): IsoDate {
	return iso(fy, 4, 1);
}

export function financialYearEnd(fy: number): IsoDate {
	return iso(fy + 1, 3, 31);
}

export const minDate = (a: IsoDate, b: IsoDate): IsoDate => (a < b ? a : b);
export const maxDate = (a: IsoDate, b: IsoDate): IsoDate => (a > b ? a : b);
