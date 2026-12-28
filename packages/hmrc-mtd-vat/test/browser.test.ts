import { describe, expect, it } from "vitest";
import {
	type BrowserEnvironment,
	collectBrowserFraudData,
	DEVICE_ID_STORAGE_KEY,
} from "../src/browser.js";
import { buildWebAppViaServerHeaders, parseBrowserFraudData } from "../src/index.js";

const memoryStorage = () => {
	const items = new Map<string, string>();
	return {
		items,
		getItem: (key: string) => items.get(key) ?? null,
		setItem: (key: string, value: string) => void items.set(key, value),
	};
};

const env = (overrides: Partial<BrowserEnvironment> = {}): BrowserEnvironment => ({
	navigator: { userAgent: "Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0" },
	screen: { width: 2560, height: 1440, colorDepth: 24 },
	devicePixelRatio: 1.5,
	innerWidth: 1700,
	innerHeight: 900,
	localStorage: memoryStorage(),
	timezoneOffset: -60,
	randomUUID: () => "0f8fad5b-d9cb-469f-a165-70867728950e",
	...overrides,
});

describe("collectBrowserFraudData", () => {
	it("collects what the server needs, in the shape it parses", () => {
		const data = collectBrowserFraudData(env());
		expect(data).toEqual({
			jsUserAgent: "Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0",
			deviceId: "0f8fad5b-d9cb-469f-a165-70867728950e",
			screens: [
				{ width: 2560, height: 1440, scalingFactor: 1.5, colourDepth: 24 },
			],
			windowSize: { width: 1700, height: 900 },
			timezone: "UTC+01:00",
		});
		expect(parseBrowserFraudData(JSON.parse(JSON.stringify(data)))).toEqual(data);
		expect(
			buildWebAppViaServerHeaders(data, {
				clientPublicIp: "198.51.100.0",
				clientPublicIpTimestamp: new Date(),
				clientPublicPort: 51000,
				userIds: { financica: "usr_1" },
				multiFactor: [
					{ type: "TOTP", timestamp: new Date(), uniqueReference: "abc" },
				],
				vendorForwarded: [{ by: "203.0.113.6", for: "198.51.100.0" }],
				vendorLicenseIds: { financica: "abc" },
				vendorProductName: "Financica",
				vendorPublicIp: "203.0.113.6",
				vendorVersion: { financica: "1.0.0" },
			})["Gov-Client-Screens"],
		).toBe("width=2560&height=1440&scaling-factor=1.5&colour-depth=24");
	});

	it("keeps the device ID across visits", () => {
		const storage = memoryStorage();
		let n = 0;
		const ids = [
			"11111111-1111-4111-8111-111111111111",
			"22222222-2222-4222-8222-222222222222",
		];
		const randomUUID = () => ids[n++] ?? "";
		const first = collectBrowserFraudData(
			env({ localStorage: storage, randomUUID }),
		);
		const second = collectBrowserFraudData(
			env({ localStorage: storage, randomUUID }),
		);
		expect(second.deviceId).toBe(first.deviceId);
		expect(storage.items.get(DEVICE_ID_STORAGE_KEY)).toBe(ids[0]);
		// Deleted by the user: a new one is made.
		storage.items.clear();
		expect(
			collectBrowserFraudData(env({ localStorage: storage, randomUUID }))
				.deviceId,
		).toBe(ids[1]);
	});

	it.each([
		[0, "UTC+00:00"],
		[-60, "UTC+01:00"],
		[75, "UTC-01:15"],
		[-330, "UTC+05:30"],
		[300, "UTC-05:00"],
	])("writes offset %i as %s", (timezoneOffset, expected) => {
		expect(collectBrowserFraudData(env({ timezoneOffset })).timezone).toBe(
			expected,
		);
	});
});
