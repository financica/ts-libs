import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BnrParseError, parseBnrRates } from "../src/index.js";

const fixture = (name: string) =>
	readFileSync(join(import.meta.dirname, "fixtures", name), "utf8");

describe("parseBnrRates", () => {
	it("reads the latest publication, one rate per currency", () => {
		const rates = parseBnrRates(fixture("latest-2026-12-23.xml"));
		expect(rates).toHaveLength(37);
		expect(new Set(rates?.map((rate) => rate.date))).toEqual(
			new Set(["2026-12-23"]),
		);
		expect(rates?.find((rate) => rate.currency === "EUR")).toEqual({
			currency: "EUR",
			rate: 5.3493,
			date: "2026-12-23",
			value: "5.3493",
			multiplier: 1,
		});
	});

	it("prices one unit of a currency quoted per hundred", () => {
		const rates = parseBnrRates(fixture("latest-2026-12-23.xml"));
		expect(rates?.filter((rate) => rate.multiplier !== 1)).toEqual([
			{
				currency: "HUF",
				rate: 0.014576,
				date: "2026-12-23",
				value: "1.4576",
				multiplier: 100,
			},
			{
				currency: "IDR",
				rate: 0.000271,
				date: "2026-12-23",
				value: "0.0271",
				multiplier: 100,
			},
			{
				currency: "ISK",
				rate: 0.039391,
				date: "2026-12-23",
				value: "3.9391",
				multiplier: 100,
			},
			{
				currency: "JPY",
				rate: 0.030956,
				date: "2026-12-23",
				value: "3.0956",
				multiplier: 100,
			},
			{
				currency: "KRW",
				rate: 0.00374,
				date: "2026-12-23",
				value: "0.3740",
				multiplier: 100,
			},
		]);
	});

	it("reads every day of a multi-day file", () => {
		const rates = parseBnrRates(fixture("ten-days-2026-12-23.xml")) ?? [];
		expect([...new Set(rates.map((rate) => rate.date))]).toEqual([
			"2026-12-23",
			"2026-12-22",
			"2026-12-21",
			"2026-12-18",
			"2026-12-17",
			"2026-12-16",
			"2026-12-15",
			"2026-12-14",
			"2026-12-11",
			"2026-12-10",
		]);
		expect(rates).toHaveLength(370);
	});

	it("reads a year file in the older namespace and layout", () => {
		const rates = parseBnrRates(fixture("year-2015-head.xml")) ?? [];
		expect([...new Set(rates.map((rate) => rate.date))]).toEqual([
			"2015-01-05",
			"2015-01-06",
			"2015-01-07",
		]);
		expect(rates.find((rate) => rate.currency === "BGN")).toMatchObject({
			date: "2015-01-05",
			value: "2.2994",
		});
	});

	it("leaves out a currency on the days BNR had not quoted it yet", () => {
		const rates = parseBnrRates(fixture("year-2007-head.xml")) ?? [];
		expect(new Set(rates.map((rate) => rate.date))).toEqual(
			new Set(["2007-01-03", "2007-01-04"]),
		);
		expect(rates.some((rate) => rate.currency === "EUR")).toBe(true);
		expect(rates.filter((rate) => rate.currency === "BGN")).toEqual([]);
	});

	it("returns null for a document that is not a BNR rate feed", () => {
		expect(parseBnrRates("<html><body>maintenance</body></html>")).toBeNull();
		expect(
			parseBnrRates(
				'<DataSet xmlns="urn:other"><Cube date="2026-01-05"/></DataSet>',
			),
		).toBeNull();
	});

	it("throws on a rate it cannot read instead of dropping it", () => {
		const broken = fixture("latest-2026-12-23.xml").replace(">5.3493<", ">n/a<");
		expect(() => parseBnrRates(broken)).toThrow(BnrParseError);
		const undated = fixture("latest-2026-12-23.xml").replace(
			'Cube date="2026-12-23"',
			'Cube date="23.12.2026"',
		);
		expect(() => parseBnrRates(undated)).toThrow(BnrParseError);
	});
});
