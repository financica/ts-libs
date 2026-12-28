import { describe, expect, it } from "vitest";
import {
	type BrowserFraudData,
	buildWebAppViaServerHeaders,
	classifyIp,
	HmrcValidationError,
	parseBrowserFraudData,
	percentEncode,
	type ServerFraudData,
	validateWebAppViaServerHeaders,
	WEB_APP_VIA_SERVER_HEADERS,
} from "../src/index.js";

// Values from the examples in HMRC's WEB_APP_VIA_SERVER specification
// (https://developer.service.hmrc.gov.uk/guides/fraud-prevention/connection-method/web-app-via-server/).
const browser: BrowserFraudData = {
	jsUserAgent:
		"Mozilla/5.0 (iPad; U; CPU OS 3_2_1 like Mac OS X; en-us) AppleWebKit/531.21.10 (KHTML, like Gecko) Mobile/7B405",
	deviceId: "beec798b-b366-47fa-b1f8-92cede14a1ce",
	screens: [
		{ width: 1920, height: 1080, scalingFactor: 1, colourDepth: 16 },
		{ width: 3000, height: 2000, scalingFactor: 1.25, colourDepth: 16 },
	],
	windowSize: { width: 1256, height: 803 },
	timezone: "UTC+00:00",
};

const waf = "2001:0db8:85a3:0000:0000:8a2e:0370:7334";

const server: ServerFraudData = {
	clientPublicIp: "198.51.100.0",
	clientPublicIpTimestamp: new Date("2020-09-21T14:30:05.123Z"),
	clientPublicPort: 12345,
	userIds: { "my-application": "alice123" },
	multiFactor: [
		{
			type: "AUTH_CODE",
			timestamp: new Date("2021-11-21T13:23:00.000Z"),
			uniqueReference:
				"fc4b5fd6816f75a7c81fc8eaa9499d6a299bd803397166e8c4cf9280b801d62c",
		},
	],
	vendorForwarded: [
		{ by: waf, for: "198.51.100.0" },
		{ by: "203.0.113.6", for: waf },
		{ by: "176.30.57.118", for: "203.0.113.6" },
	],
	vendorLicenseIds: {
		"my-licensed-software":
			"8D7963490527D33716835EE7C195516D5E562E03B224E9B359836466EE40CDE1",
	},
	vendorProductName: "Product Name",
	vendorPublicIp: waf,
	vendorVersion: { "my-web-app": "2.2.2" },
};

describe("buildWebAppViaServerHeaders", () => {
	it("encodes every header as HMRC's examples show", () => {
		const headers = buildWebAppViaServerHeaders(browser, server);
		expect(Object.keys(headers)).toEqual([...WEB_APP_VIA_SERVER_HEADERS]);
		expect(headers).toEqual({
			"Gov-Client-Connection-Method": "WEB_APP_VIA_SERVER",
			"Gov-Client-Browser-JS-User-Agent": browser.jsUserAgent,
			"Gov-Client-Device-ID": "beec798b-b366-47fa-b1f8-92cede14a1ce",
			"Gov-Client-Multi-Factor":
				"type=AUTH_CODE&timestamp=2021-11-21T13%3A23%3A00.000Z&unique-reference=fc4b5fd6816f75a7c81fc8eaa9499d6a299bd803397166e8c4cf9280b801d62c",
			"Gov-Client-Public-IP": "198.51.100.0",
			"Gov-Client-Public-IP-Timestamp": "2020-09-21T14:30:05.123Z",
			"Gov-Client-Public-Port": "12345",
			"Gov-Client-Screens":
				"width=1920&height=1080&scaling-factor=1&colour-depth=16,width=3000&height=2000&scaling-factor=1.25&colour-depth=16",
			"Gov-Client-Timezone": "UTC+00:00",
			"Gov-Client-User-IDs": "my-application=alice123",
			"Gov-Client-Window-Size": "width=1256&height=803",
			// Example 2 of the specification, character for character.
			"Gov-Vendor-Forwarded":
				"by=2001%3A0db8%3A85a3%3A0000%3A0000%3A8a2e%3A0370%3A7334&for=198.51.100.0,by=203.0.113.6&for=2001%3A0db8%3A85a3%3A0000%3A0000%3A8a2e%3A0370%3A7334,by=176.30.57.118&for=203.0.113.6",
			"Gov-Vendor-License-IDs":
				"my-licensed-software=8D7963490527D33716835EE7C195516D5E562E03B224E9B359836466EE40CDE1",
			"Gov-Vendor-Product-Name": "Product%20Name",
			"Gov-Vendor-Public-IP": waf,
			"Gov-Vendor-Version": "my-web-app=2.2.2",
		});
	});

	it("percent-encodes user identifiers and leaves separators alone", () => {
		const headers = buildWebAppViaServerHeaders(browser, {
			...server,
			userIds: { financica: "usr_3x", email: "jo+vat@example.co.uk" },
		});
		expect(headers["Gov-Client-User-IDs"]).toBe(
			"financica=usr_3x&email=jo%2Bvat%40example.co.uk",
		);
	});

	it("refuses missing data unless HMRC agreed to the omission", () => {
		const withoutMfa = { ...server, multiFactor: [], vendorLicenseIds: null };
		expect(() => buildWebAppViaServerHeaders(browser, withoutMfa)).toThrow(
			HmrcValidationError,
		);
		const headers = buildWebAppViaServerHeaders(browser, withoutMfa, {
			agreedOmissions: ["Gov-Client-Multi-Factor", "Gov-Vendor-License-IDs"],
		});
		expect(headers).not.toHaveProperty("Gov-Client-Multi-Factor");
		expect(headers).not.toHaveProperty("Gov-Vendor-License-IDs");
	});

	it("percent-encodes characters outside US-ASCII in free text", () => {
		const headers = buildWebAppViaServerHeaders(
			{ ...browser, jsUserAgent: "Agent/1.0 (Zürich)" },
			{ ...server, vendorProductName: "Financica (UK)" },
		);
		expect(headers["Gov-Client-Browser-JS-User-Agent"]).toBe(
			"Agent/1.0 (Z%C3%BCrich)",
		);
		expect(headers["Gov-Vendor-Product-Name"]).toBe("Financica%20%28UK%29");
	});
});

describe("validateWebAppViaServerHeaders", () => {
	const valid = buildWebAppViaServerHeaders(browser, server);
	const issues = (patch: Record<string, string | undefined>) => {
		const headers: Record<string, string> = {};
		for (const [k, v] of Object.entries({ ...valid, ...patch }))
			if (v !== undefined) headers[k] = v;
		return validateWebAppViaServerHeaders(headers).map(
			(i) => `${i.path} ${i.code}`,
		);
	};

	it("passes the built headers, whatever the header name's case", () => {
		expect(issues({})).toEqual([]);
		const lower = Object.fromEntries(
			Object.entries(valid).map(([k, v]) => [k.toLowerCase(), v]),
		);
		expect(validateWebAppViaServerHeaders(lower)).toEqual([]);
	});

	it("reports missing and empty headers", () => {
		expect(
			issues({ "Gov-Client-Device-ID": undefined, "Gov-Client-Timezone": "" }),
		).toEqual([
			"Gov-Client-Device-ID MISSING_HEADER",
			"Gov-Client-Timezone EMPTY_HEADER",
		]);
	});

	it("checks each header's format", () => {
		expect(issues({ "Gov-Client-Connection-Method": "WEB_APP" })).toEqual([
			"Gov-Client-Connection-Method INVALID_HEADER",
		]);
		expect(issues({ "Gov-Client-Device-ID": "device-1" })).toEqual([
			"Gov-Client-Device-ID INVALID_HEADER",
		]);
		expect(
			issues({ "Gov-Client-Public-IP-Timestamp": "2020-09-21T14:30:05Z" }),
		).toEqual(["Gov-Client-Public-IP-Timestamp INVALID_HEADER"]);
		expect(issues({ "Gov-Client-Public-Port": "443" })).toEqual([
			"Gov-Client-Public-Port INVALID_HEADER",
		]);
		expect(issues({ "Gov-Client-Timezone": "Europe/London" })).toEqual([
			"Gov-Client-Timezone INVALID_HEADER",
		]);
		expect(issues({ "Gov-Client-Window-Size": "width=0&height=803" })).toEqual([
			"Gov-Client-Window-Size INVALID_HEADER",
		]);
		expect(
			issues({ "Gov-Client-Screens": "width=1920&height=1080&scaling-factor=1" }),
		).toEqual(["Gov-Client-Screens INVALID_HEADER"]);
		expect(
			issues({
				"Gov-Client-Multi-Factor":
					"type=SMS&timestamp=2021-11-21T13%3A23Z&unique-reference=x",
			}),
		).toEqual(["Gov-Client-Multi-Factor INVALID_HEADER"]);
		// HMRC's own minimum timestamp form passes.
		expect(
			issues({
				"Gov-Client-Multi-Factor":
					"type=TOTP&timestamp=2021-11-21T13%3A20Z&unique-reference=x",
			}),
		).toEqual([]);
	});

	it("refuses unencoded key-value data", () => {
		expect(issues({ "Gov-Client-User-IDs": "email=jo@example.com" })).toEqual([
			"Gov-Client-User-IDs INVALID_HEADER",
		]);
		expect(
			issues({ "Gov-Client-Browser-JS-User-Agent": "Agent (Zürich)" }),
		).toEqual(["Gov-Client-Browser-JS-User-Agent INVALID_HEADER"]);
	});

	it("refuses placeholders", () => {
		expect(issues({ "Gov-Vendor-License-IDs": "my-software=undefined" })).toEqual([
			"Gov-Vendor-License-IDs INVALID_HEADER",
		]);
		expect(issues({ "Gov-Client-Browser-JS-User-Agent": "null" })).toEqual([
			"Gov-Client-Browser-JS-User-Agent INVALID_HEADER",
		]);
	});

	it("refuses private addresses where a public one is required", () => {
		expect(issues({ "Gov-Client-Public-IP": "10.0.0.1" })).toContain(
			"Gov-Client-Public-IP INVALID_HEADER",
		);
		expect(issues({ "Gov-Vendor-Public-IP": "fe80::1" })).toContain(
			"Gov-Vendor-Public-IP INVALID_HEADER",
		);
	});

	it("checks the first forwarded hop against the public IPs", () => {
		expect(issues({ "Gov-Client-Public-IP": "198.51.100.7" })).toEqual([
			"Gov-Vendor-Forwarded INCONSISTENT_HEADERS",
		]);
		expect(issues({ "Gov-Vendor-Public-IP": "203.0.113.6" })).toEqual([
			"Gov-Vendor-Forwarded INCONSISTENT_HEADERS",
		]);
	});

	it("lets an agreed omission be absent or empty", () => {
		const headers: Record<string, string> = {
			...valid,
			"Gov-Client-Multi-Factor": "",
		};
		delete headers["Gov-Vendor-License-IDs"];
		expect(
			validateWebAppViaServerHeaders(headers, {
				agreedOmissions: ["Gov-Client-Multi-Factor", "Gov-Vendor-License-IDs"],
			}),
		).toEqual([]);
	});
});

describe("classifyIp", () => {
	it.each([
		["198.51.100.0", "public"],
		["192.168.1.10", "private"],
		["172.20.0.1", "private"],
		["100.64.1.1", "private"],
		["127.0.0.1", "private"],
		["2001:db8::1", "public"],
		["::1", "private"],
		["fd12:3456::1", "private"],
		["::ffff:10.1.2.3", "private"],
		["999.1.1.1", null],
		["example.com", null],
		["1:2:3", null],
	] as const)("%s is %s", (ip, expected) => {
		expect(classifyIp(ip)).toBe(expected);
	});
});

describe("percentEncode", () => {
	it("leaves only RFC 3986 unreserved characters", () => {
		expect(percentEncode("a-b_c.d~e!'()* :/é")).toBe(
			"a-b_c.d~e%21%27%28%29%2A%20%3A%2F%C3%A9",
		);
	});
});

describe("parseBrowserFraudData", () => {
	it("reads what the collector posts", () => {
		expect(parseBrowserFraudData(JSON.parse(JSON.stringify(browser)))).toEqual(
			browser,
		);
	});

	it("names every malformed field", () => {
		try {
			parseBrowserFraudData({
				...browser,
				deviceId: "x",
				screens: [{ width: 0 }],
			});
			expect.unreachable();
		} catch (error) {
			expect(error).toBeInstanceOf(HmrcValidationError);
			expect((error as HmrcValidationError).issues.map((i) => i.path)).toEqual([
				"/deviceId",
				"/screens/0",
			]);
		}
	});
});
