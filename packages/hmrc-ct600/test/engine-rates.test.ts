/**
 * Small profits rate and marginal relief, checked against the worked examples
 * of HMRC's Company Taxation Manual. Each expected figure is the manual's own;
 * where the manual rounds to whole pounds, the exact figure its formula gives
 * is asserted and the manual's rounded figure noted.
 */
import { describe, expect, it } from "vitest";
import { taxByFinancialYear } from "../src/index.js";
import { computed, gbp, trading } from "./engine-helpers.js";

describe("CTM03925: marginal relief with exempt distributions", () => {
	// Period ended 30 September 2026, profits GBP 90,000, no associated
	// companies, GBP 8,000 exempt distributions.
	const c = computed(
		trading("2025-10-01", "2026-09-30", 90_000, {
			exemptDistributions: gbp(8_000),
		}),
	);

	it("charges the main rate on taxable total profits", () => {
		// "GBP 90,000 x 25% = GBP 22,500"
		expect(c.corporationTax).toBe(gbp(22_500));
		expect(c.augmentedProfits).toBe(gbp(98_000));
	});

	it("deducts F x (U - A) x N/A", () => {
		// (3/200 x (250,000 - 98,000)) x (90,000 / 98,000) = 2,093.877...; the manual shows GBP 2,094.
		expect(c.marginalRelief).toBe(209_388);
		expect(Math.round(c.marginalRelief / 100)).toBe(2_094);
		expect(c.boxes.b435).toBe(209_388);
		expect(c.boxes.b329).toBe(true);
		// CT liability GBP 22,500 - GBP 2,094 = GBP 20,406 (to the pound).
		expect(Math.round(c.netCorporationTax / 100)).toBe(20_406);
		expect(c.boxes.b440).toBe(
			c.boxes.b430 !== undefined ? c.boxes.b430 - 209_388 : Number.NaN,
		);
	});

	it("splits box 335 between the two financial years so the rows add up to box 315", () => {
		const rows = c.boxes.financialYears.flatMap((f) => f.rows);
		expect(c.boxes.financialYears.map((f) => f.year)).toEqual([2025, 2026]);
		expect(rows.reduce((s, r) => s + r.profit, 0)).toBe(c.boxes.b315);
		// Rule 9198: 90,000 x 182 / 365 = 44,876.7, rounded half up.
		expect(rows[0]?.profit).toBe(gbp(44_877));
		expect(rows.every((r) => r.rateBasisPoints === 2500)).toBe(true);
	});
});

describe("CTM03930: accounting period of less than 12 months", () => {
	// 1 January 2024 to 30 September 2024, profits GBP 55,000. The manual uses
	// 9/12 and notes that strictly the reduction is by days: 274 / 365.
	const c = computed(trading("2024-01-01", "2024-09-30", 55_000));

	it("reduces the limits by days and gives marginal relief", () => {
		expect(c.financialYears.map((f) => f.treatment)).toEqual([
			"marginal-relief",
			"marginal-relief",
		]);
		// Upper limit 250,000 x 274/365 = 187,671.23 (the manual's 9/12 gives 187,500).
		const upper = c.financialYears.reduce((s, f) => s + f.upperLimit, 0);
		expect(Math.abs(upper - 18_767_123)).toBeLessThanOrEqual(1);
		// 3/200 x (187,671.23 - 55,000) = 1,990.07 (the manual's 9/12 basis gives 1,987.50).
		expect(c.marginalRelief).toBe(199_007);
		// GBP 55,000 x 25% = GBP 13,750
		expect(c.corporationTax).toBe(gbp(13_750));
	});
});

describe("CTM03935: associated companies divide the limits", () => {
	it("divides by one plus the number of associated companies", () => {
		// Three associated companies, 12 months to 31 March 2024: GBP 12,500 and GBP 62,500.
		const [fy] = taxByFinancialYear({
			period: { start: "2023-04-01", end: "2024-03-31" },
			taxableTotalProfits: gbp(100_000),
			exemptDistributions: 0,
			associatedCompanies: 3,
		});
		expect(fy?.lowerLimit).toBe(gbp(12_500));
		expect(fy?.upperLimit).toBe(gbp(62_500));
	});
});

describe("CTM03955: period straddling 1 April 2023", () => {
	// 1 January 2023 to 31 December 2023, profits GBP 175,000, two associated companies.
	const c = computed(
		trading("2023-01-01", "2023-12-31", 175_000, { associatedCompanies: 2 }),
	);

	it("apportions profits by days and taxes the FY2022 part at 19%", () => {
		const [fy22, fy23] = c.financialYears;
		expect(fy22?.days).toBe(90);
		expect(fy22?.profits).toBe(gbp(43_151));
		expect(fy22?.tax).toBe(gbp(8_198.69));
		expect(fy23?.days).toBe(275);
		expect(fy23?.profits).toBe(gbp(131_849));
	});

	it("reduces the FY2023 limits by days in the financial year (366) and finds the main rate", () => {
		const fy23 = c.financialYears[1];
		// 250,000 x 275/366 / 3 = 62,613.84 (the manual rounds to 62,614).
		expect(Math.round((fy23?.upperLimit ?? 0) / 100)).toBe(62_614);
		expect(Math.round((fy23?.lowerLimit ?? 0) / 100)).toBe(12_523);
		expect(fy23?.treatment).toBe("main-rate");
		expect(fy23?.tax).toBe(gbp(32_962.25));
	});

	it("totals GBP 41,160.94 with no marginal relief", () => {
		expect(c.corporationTax).toBe(gbp(41_160.94));
		expect(c.marginalRelief).toBe(0);
		expect(c.boxes.b329).toBeUndefined();
	});
});

describe("CTM03956: change in associated companies, no change in rates or limits", () => {
	// 1 October 2023 to 30 September 2024, profits GBP 55,000, associated with
	// two companies for part of the period: counted for the whole period (s18E(2)).
	const c = computed(
		trading("2023-10-01", "2024-09-30", 55_000, { associatedCompanies: 2 }),
	);

	it("gives GBP 425 marginal relief and GBP 13,325 tax", () => {
		// (83,333 - 55,000) x 3/200 = 425
		expect(c.marginalRelief).toBe(gbp(425));
		expect(c.corporationTax).toBe(gbp(13_750));
		expect(c.netCorporationTax).toBe(gbp(13_325));
	});
});

describe("CTM03925: the marginal rate band", () => {
	it("charges 19% at the lower limit and 25% without relief at the upper limit", () => {
		// "GBP 50,000 x 19% = GBP 9,500" and "GBP 250,000 x 25% = GBP 62,500"
		const low = computed(trading("2024-04-01", "2025-03-31", 50_000));
		expect(low.netCorporationTax).toBe(gbp(9_500));
		expect(low.financialYears[0]?.rateBasisPoints).toBe(1900);
		const high = computed(trading("2024-04-01", "2025-03-31", 250_000));
		expect(high.netCorporationTax).toBe(gbp(62_500));
		expect(high.marginalRelief).toBe(0);
	});
});
