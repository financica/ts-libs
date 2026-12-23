import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BnrApiError, BnrClient, BnrError, type FetchLike } from "../src/index.js";

const fixture = (name: string) =>
	readFileSync(join(import.meta.dirname, "fixtures", name), "utf8");

const FILES: Record<string, string> = {
	"https://curs.bnr.ro/nbrfxrates.xml": fixture("latest-2026-12-23.xml"),
	"https://curs.bnr.ro/nbrfxrates10days.xml": fixture("ten-days-2026-12-23.xml"),
	"https://curs.bnr.ro/files/xml/years/nbrfxrates2015.xml":
		fixture("year-2015-head.xml"),
};

const serving = (files: Record<string, string> = FILES) => {
	const requests: string[] = [];
	const fetch: FetchLike = async (url) => {
		requests.push(url);
		const body = files[url];
		return {
			ok: body !== undefined,
			status: body === undefined ? 502 : 200,
			text: async () => body ?? "Bad Gateway",
		};
	};
	return { fetch, requests };
};

const client = (fetch: FetchLike) =>
	new BnrClient({ fetch, today: () => "2026-12-23" });

describe("BnrClient", () => {
	it("returns the latest publication sorted by currency", async () => {
		const { fetch } = serving();
		const rates = await client(fetch).getLatest();
		expect(rates.map((rate) => rate.currency).slice(0, 3)).toEqual([
			"AED",
			"AUD",
			"BRL",
		]);
		expect(rates.every((rate) => rate.date === "2026-12-23")).toBe(true);
	});

	it("answers a recent window from the ten-day file, oldest first", async () => {
		const { fetch, requests } = serving();
		const series = await client(fetch).getSeries("2026-12-18", "2026-12-22", [
			"EUR",
			"USD",
		]);
		expect(requests).toEqual(["https://curs.bnr.ro/nbrfxrates10days.xml"]);
		expect(
			series.rates.map((rate) => [rate.date, rate.currency, rate.rate]),
		).toEqual([
			["2026-12-18", "EUR", 5.3491],
			["2026-12-18", "USD", 4.991],
			["2026-12-21", "EUR", 5.3493],
			["2026-12-21", "USD", 4.9975],
			["2026-12-22", "EUR", 5.3492],
			["2026-12-22", "USD", 4.9988],
		]);
	});

	it("answers an older window from year files, fetching a closed year once", async () => {
		const { fetch, requests } = serving();
		const bnr = client(fetch);
		const series = await bnr.getSeries("2015-01-06", "2015-01-07", ["EUR"]);
		expect(series.rates.map((rate) => rate.date)).toEqual([
			"2015-01-06",
			"2015-01-07",
		]);
		await bnr.getSeries("2015-01-05", "2015-01-05");
		expect(requests).toEqual([
			"https://curs.bnr.ro/files/xml/years/nbrfxrates2015.xml",
		]);
	});

	it("makes no request for a window that has not started", async () => {
		const { fetch, requests } = serving();
		const series = await client(fetch).getSeries("2027-01-04", "2027-01-08");
		expect(series.rates).toEqual([]);
		expect(requests).toEqual([]);
	});

	it("rejects an inverted range and a year before the feed starts", async () => {
		const { fetch } = serving();
		await expect(
			client(fetch).getSeries("2026-02-01", "2026-01-01"),
		).rejects.toThrow(BnrError);
		await expect(client(fetch).getYear(2004)).rejects.toThrow(BnrError);
	});

	it("reports an HTTP failure with its status and body", async () => {
		const { fetch } = serving({});
		const failure = await client(fetch)
			.getLatest()
			.catch((error: unknown) => error);
		expect(failure).toBeInstanceOf(BnrApiError);
		expect(failure).toMatchObject({ status: 502, details: "Bad Gateway" });
	});

	it("refuses a 200 that is not the feed", async () => {
		const { fetch } = serving({
			"https://curs.bnr.ro/nbrfxrates.xml": "<html></html>",
		});
		await expect(client(fetch).getLatest()).rejects.toThrow(BnrError);
	});

	it("wraps a network failure", async () => {
		const cause = new TypeError("fetch failed");
		const bnr = new BnrClient({
			fetch: async () => {
				throw cause;
			},
		});
		await expect(bnr.getLatest()).rejects.toMatchObject({
			name: "BnrError",
			cause,
		});
	});
});
