/**
 * Integer pence arithmetic. Every multiplication by a fraction goes through
 * BigInt so no intermediate product loses precision, and every rounding is
 * named at the call site.
 */
import { Ct600InputError } from "../errors.js";
import type { Pence } from "./types.js";

export type Rounding = "down" | "up" | "half-up";

/**
 * `amount * numerator / denominator`, rounded as asked. `down` and `up` round
 * towards minus and plus infinity; `half-up` rounds halves away from zero.
 */
export function mulDiv(
	amount: number,
	numerator: number,
	denominator: number,
	rounding: Rounding,
): number {
	if (denominator <= 0) throw new RangeError("denominator must be positive");
	const n = BigInt(amount) * BigInt(numerator);
	const d = BigInt(denominator);
	let q = n / d;
	const r = n % d;
	if (r !== 0n) {
		const negative = n < 0n;
		if (rounding === "down" && negative) q -= 1n;
		else if (rounding === "up" && !negative) q += 1n;
		else if (rounding === "half-up") {
			const twice = (r < 0n ? -r : r) * 2n;
			if (twice >= d) q += negative ? -1n : 1n;
		}
	}
	return Number(q);
}

/** Validates an amount the caller supplied: a safe integer, optionally non-negative. */
export function pence(
	value: number | null | undefined,
	field: string,
	opts: { allowNegative?: boolean } = {},
): Pence {
	if (value === null || value === undefined) return 0;
	if (!Number.isSafeInteger(value))
		throw new Ct600InputError(`${field}: amounts are integer pence, got ${value}`);
	if (!opts.allowNegative && value < 0)
		throw new Ct600InputError(`${field}: must not be negative, got ${value}`);
	return value;
}

/** Whole pounds, rounded down, still expressed in pence. */
export const floorPounds = (p: Pence): Pence => mulDiv(p, 1, 100, "down") * 100;
/** Whole pounds, rounded up, still expressed in pence. */
export const ceilPounds = (p: Pence): Pence => mulDiv(p, 1, 100, "up") * 100;

export const sum = (values: readonly number[]): number =>
	values.reduce((a, b) => a + b, 0);
export const clamp0 = (v: number): number => (v < 0 ? 0 : v);
