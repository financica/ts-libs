import { computeCorporationTax } from "../src/index.js";
import type { CtComputation, CtInput } from "../src/index.js";

/** Pounds to pence, for readable fixtures. */
export const gbp = (pounds: number): number => Math.round(pounds * 100);

/** Computes and fails the test unless the engine computed. */
export function computed(input: CtInput): CtComputation {
	const result = computeCorporationTax(input);
	if (result.status !== "computed")
		throw new Error(`refused: ${result.refusals.map((r) => r.code).join(", ")}`);
	return result;
}

/** A company whose only profits are trading profits equal to its accounts profit. */
export const trading = (
	start: string,
	end: string,
	profitPounds: number,
	extra: Partial<CtInput> = {},
): CtInput => ({
	period: { start, end },
	accountingProfitBeforeTax: gbp(profitPounds),
	associatedCompanies: 0,
	...extra,
});
