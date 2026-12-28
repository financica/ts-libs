import { describe, expect, it } from "vitest";
import {
	buildVatReturn,
	HmrcValidationError,
	validateVatReturn,
	type VatReturn,
	vatReturnRequestBody,
} from "../src/index.js";

// HMRC's own request example ("VAT Return with decimals") from the VAT (MTD)
// 1.0 OpenAPI specification, in pence.
const hmrcExample: VatReturn = {
	periodKey: "A001",
	vatDueSales: 10550,
	vatDueAcquisitions: -10045,
	totalVatDue: 505,
	vatReclaimedCurrPeriod: 10515,
	netVatDue: 10010,
	totalValueSalesExVAT: 30000,
	totalValuePurchasesExVAT: 30000,
	totalValueGoodsSuppliedExVAT: 300000,
	totalAcquisitionsExVAT: 300000,
};

const codes = (value: Parameters<typeof validateVatReturn>[0]) =>
	validateVatReturn(value).map((issue) => `${issue.path} ${issue.code}`);

describe("validateVatReturn", () => {
	it("accepts HMRC's own examples", () => {
		expect(codes({ ...hmrcExample, finalised: true })).toEqual([]);
		expect(
			codes({
				periodKey: "#001",
				vatDueSales: 10000,
				vatDueAcquisitions: 10000,
				totalVatDue: 20000,
				vatReclaimedCurrPeriod: 10000,
				netVatDue: 10000,
				totalValueSalesExVAT: 50000,
				totalValuePurchasesExVAT: 50000,
				totalValueGoodsSuppliedExVAT: 50000,
				totalAcquisitionsExVAT: 50000,
			}),
		).toEqual([]);
	});

	it("requires box 3 to be box 1 plus box 2", () => {
		expect(codes({ ...hmrcExample, totalVatDue: 506, netVatDue: 10009 })).toEqual([
			"/totalVatDue VAT_TOTAL_VALUE",
		]);
	});

	it("requires box 5 to be the difference between boxes 3 and 4, never negative", () => {
		// A repayment: box 4 exceeds box 3, and box 5 is still positive.
		expect(codes({ ...hmrcExample, netVatDue: -10010 })).toEqual([
			"/netVatDue INVALID_MONETARY_AMOUNT",
			"/netVatDue VAT_NET_VALUE",
		]);
		expect(codes({ ...hmrcExample, netVatDue: 10011 })).toEqual([
			"/netVatDue VAT_NET_VALUE",
		]);
	});

	it("takes whole pounds only in boxes 6 to 9", () => {
		expect(codes({ ...hmrcExample, totalValueSalesExVAT: 30050 })).toEqual([
			"/totalValueSalesExVAT INVALID_MONETARY_AMOUNT",
		]);
		expect(codes({ ...hmrcExample, totalAcquisitionsExVAT: -100 })).toEqual([]);
	});

	it("refuses amounts that are not integer pence", () => {
		expect(codes({ ...hmrcExample, vatDueSales: 105.5 })).toEqual([
			"/vatDueSales INVALID_MONETARY_AMOUNT",
		]);
	});

	it("enforces the specification's ranges", () => {
		const max = 999_999_999_999_999;
		const atLimit = buildVatReturn({
			...hmrcExample,
			vatDueSales: max,
			vatDueAcquisitions: 0,
			vatReclaimedCurrPeriod: max,
		});
		expect(codes(atLimit)).toEqual([]);
		expect(
			codes({ ...atLimit, vatDueSales: max + 1, totalVatDue: max + 1 }),
		).toContain("/vatDueSales INVALID_MONETARY_AMOUNT");
		// Box 5 tops out at 99,999,999,999.99.
		const bigNet = buildVatReturn({
			...hmrcExample,
			vatDueSales: 10_000_000_000_000,
			vatDueAcquisitions: 0,
			vatReclaimedCurrPeriod: 0,
		});
		expect(codes(bigNet)).toEqual(["/netVatDue INVALID_MONETARY_AMOUNT"]);
		expect(
			codes({ ...hmrcExample, totalValuePurchasesExVAT: 1_000_000_000_000_000 }),
		).toEqual(["/totalValuePurchasesExVAT INVALID_MONETARY_AMOUNT"]);
	});

	it("checks the period key and the declaration", () => {
		expect(codes({ ...hmrcExample, periodKey: "18A" })).toEqual([
			"/periodKey PERIOD_KEY_INVALID",
		]);
		expect(codes({ ...hmrcExample, finalised: false })).toEqual([
			"/finalised NOT_FINALISED",
		]);
	});
});

describe("buildVatReturn", () => {
	it("derives boxes 3 and 5", () => {
		const { totalVatDue: _3, netVatDue: _5, ...input } = hmrcExample;
		expect(buildVatReturn(input)).toEqual(hmrcExample);
	});
});

describe("vatReturnRequestBody", () => {
	it("writes HMRC's JSON in pounds", () => {
		expect(
			JSON.parse(vatReturnRequestBody({ ...hmrcExample, finalised: true })),
		).toEqual({
			periodKey: "A001",
			vatDueSales: 105.5,
			vatDueAcquisitions: -100.45,
			totalVatDue: 5.05,
			vatReclaimedCurrPeriod: 105.15,
			netVatDue: 100.1,
			totalValueSalesExVAT: 300,
			totalValuePurchasesExVAT: 300,
			totalValueGoodsSuppliedExVAT: 3000,
			totalAcquisitionsExVAT: 3000,
			finalised: true,
		});
	});

	it("refuses a return HMRC would refuse", () => {
		expect(() =>
			vatReturnRequestBody({ ...hmrcExample, netVatDue: 1, finalised: true }),
		).toThrow(HmrcValidationError);
	});
});
