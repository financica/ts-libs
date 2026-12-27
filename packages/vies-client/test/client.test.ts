import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	type FetchLike,
	parseViesVatNumber,
	toViesCountryCode,
	ViesApiError,
	ViesClient,
	ViesError,
	ViesRefusalError,
} from "../src/index.js";

// Captured from VIES on 2026-12-27: AB InBev's number, and one no state issued.
const fixture = (name: string) =>
	readFileSync(join(import.meta.dirname, "fixtures", name), "utf8");

const answering = (body: string, status = 200) => {
	const requests: { url: string; body: unknown }[] = [];
	const fetch: FetchLike = async (url, init) => {
		requests.push({ url, body: JSON.parse(init.body) as unknown });
		return { ok: status < 300, status, text: async () => body };
	};
	return { fetch, requests };
};

const refusal = (...codes: string[]) =>
	JSON.stringify({
		actionSucceed: false,
		errorWrappers: codes.map((error) => ({ error })),
	});

describe("ViesClient.checkVatNumber", () => {
	it("sends the prefix and the bare national number", async () => {
		const { fetch, requests } = answering(fixture("valid-be.json"));
		await new ViesClient({ fetch }).checkVatNumber("be", "BE 0417.497.106");
		expect(requests).toEqual([
			{
				url: "https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number",
				body: { countryCode: "BE", vatNumber: "0417497106" },
			},
		]);
	});

	it("reads a valid number with its name and address", async () => {
		const { fetch } = answering(fixture("valid-be.json"));
		const { raw, ...check } = await new ViesClient({ fetch }).checkVatNumber(
			"BE",
			"0417497106",
		);
		expect(raw).toHaveProperty("traderName", "---");
		expect(check).toEqual({
			countryCode: "BE",
			vatNumber: "0417497106",
			valid: true,
			requestDate: "2026-12-27T04:00:00.635Z",
			name: "NV Anheuser-Busch InBev",
			address: "Grote Markt 1\n1000 Brussel",
		});
	});

	it("leaves out the fields VIES withholds as ---", async () => {
		const { fetch } = answering(fixture("invalid-be.json"));
		const { raw: _raw, ...check } = await new ViesClient({ fetch }).checkVatNumber(
			"BE",
			"0123456789",
		);
		expect(check).toEqual({
			countryCode: "BE",
			vatNumber: "0123456789",
			valid: false,
			requestDate: "2026-12-27T04:00:00.730Z",
		});
	});

	it("asks Greece as EL, whose ISO code VIES refuses", async () => {
		const { fetch, requests } = answering(fixture("valid-be.json"));
		await new ViesClient({ fetch }).checkVatNumber("GR", "GR094014201");
		expect(requests[0]?.body).toEqual({
			countryCode: "EL",
			vatNumber: "094014201",
		});
	});

	it("names the requester and returns the consultation number", async () => {
		const answer = {
			...JSON.parse(fixture("valid-be.json")),
			requestIdentifier: "WAPIAAAAZ1",
		};
		const { fetch, requests } = answering(JSON.stringify(answer));
		const check = await new ViesClient({ fetch }).checkVatNumber(
			"BE",
			"0417497106",
			{
				requester: "NL 123456789B01",
			},
		);
		expect(requests[0]?.body).toMatchObject({
			requesterMemberStateCode: "NL",
			requesterNumber: "123456789B01",
		});
		expect(check.requestIdentifier).toBe("WAPIAAAAZ1");
	});

	it("refuses a country or requester VIES does not cover before calling", async () => {
		const { fetch, requests } = answering("{}");
		const client = new ViesClient({ fetch });
		await expect(client.checkVatNumber("NO", "974761076")).rejects.toBeInstanceOf(
			ViesError,
		);
		await expect(client.checkVatNumber("BE", " ")).rejects.toBeInstanceOf(
			ViesError,
		);
		await expect(
			client.checkVatNumber("BE", "0417497106", { requester: "GB123" }),
		).rejects.toBeInstanceOf(ViesError);
		expect(requests).toEqual([]);
	});

	it("reports a throttled member state as a transient refusal", async () => {
		// VIES sends this with a 200 while France throttles.
		const { fetch } = answering(refusal("MS_MAX_CONCURRENT_REQ"));
		const failure = await new ViesClient({ fetch })
			.checkVatNumber("FR", "37977885979")
			.catch((error: unknown) => error);
		expect(failure).toBeInstanceOf(ViesRefusalError);
		expect(failure).toMatchObject({
			status: 200,
			codes: ["MS_MAX_CONCURRENT_REQ"],
			transient: true,
		});
	});

	it("reports bad input as a refusal that retrying will not fix", async () => {
		const { fetch } = answering(refusal("INVALID_INPUT"));
		const failure = await new ViesClient({ fetch })
			.checkVatNumber("BE", "1")
			.catch((error: unknown) => error);
		expect(failure).toMatchObject({ codes: ["INVALID_INPUT"], transient: false });
	});

	it("reads a refusal sent with an error status", async () => {
		const { fetch } = answering(
			JSON.stringify({
				actionSucceed: false,
				errorWrappers: [
					{ error: "VOW-ERR-11", message: "A mandatory field is missing" },
				],
			}),
			400,
		);
		await expect(
			new ViesClient({ fetch }).checkVatNumber("BE", "0417497106"),
		).rejects.toMatchObject({
			status: 400,
			codes: ["VOW-ERR-11"],
			transient: false,
		});
	});

	it("throws ViesApiError for an error status or an unexpected body", async () => {
		const failing = answering("<html>Bad gateway</html>", 502);
		await expect(
			new ViesClient({ fetch: failing.fetch }).checkVatNumber("BE", "0417497106"),
		).rejects.toMatchObject({ name: "ViesApiError", status: 502 });

		const odd = answering(JSON.stringify({ hello: "world" }));
		const failure = await new ViesClient({ fetch: odd.fetch })
			.checkVatNumber("BE", "0417497106")
			.catch((error: unknown) => error);
		expect(failure).toBeInstanceOf(ViesApiError);
		expect(failure).not.toBeInstanceOf(ViesRefusalError);
	});

	it("wraps a network failure in ViesError with its cause", async () => {
		const cause = new TypeError("fetch failed");
		const fetch: FetchLike = async () => {
			throw cause;
		};
		await expect(
			new ViesClient({ fetch }).checkVatNumber("BE", "0417497106"),
		).rejects.toMatchObject({ name: "ViesError", cause });
	});
});

describe("country codes", () => {
	it("maps GR to EL and rejects what VIES does not cover", () => {
		expect(toViesCountryCode("gr")).toBe("EL");
		expect(toViesCountryCode("XI")).toBe("XI");
		expect(toViesCountryCode("GB")).toBeNull();
		expect(toViesCountryCode("NO")).toBeNull();
	});

	it("splits a VAT number as people write it", () => {
		expect(parseViesVatNumber("BE 0417.497.106")).toEqual({
			countryCode: "BE",
			number: "0417497106",
		});
		expect(parseViesVatNumber("gr094014201")).toEqual({
			countryCode: "EL",
			number: "094014201",
		});
		expect(parseViesVatNumber("GB123456789")).toBeNull();
		expect(parseViesVatNumber("BE")).toBeNull();
	});
});
