/**
 * Browser side of the `WEB_APP_VIA_SERVER` fraud prevention headers: collects
 * what only the originating device knows, to post to the server with the
 * request that calls HMRC. Import it from `@financica/hmrc-mtd-vat/browser`;
 * it pulls in none of the server code.
 *
 * Specification: https://developer.service.hmrc.gov.uk/guides/fraud-prevention/connection-method/web-app-via-server/
 */

import type { BrowserFraudData, ScreenInfo } from "./fraud-headers.js";

export type { BrowserFraudData, ScreenInfo } from "./fraud-headers.js";

/** The browser APIs the collector reads; the globals by default. */
export interface BrowserEnvironment {
	navigator: { userAgent: string };
	screen: { width: number; height: number; colorDepth: number };
	devicePixelRatio: number;
	innerWidth: number;
	innerHeight: number;
	/** Where the device ID is kept. `null` when storage is unavailable. */
	localStorage: Pick<Storage, "getItem" | "setItem"> | null;
	/** Minutes, as `Date.prototype.getTimezoneOffset` returns them. */
	timezoneOffset: number;
	randomUUID: () => string;
}

/** The local-storage key under which the device ID is kept. */
export const DEVICE_ID_STORAGE_KEY = "hmrc-fraud-prevention-device-id";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const defaultEnvironment = (): BrowserEnvironment => {
	let storage: BrowserEnvironment["localStorage"] = null;
	try {
		storage = window.localStorage;
	} catch {
		// Storage blocked (private mode, a sandboxed frame): no persistence.
	}
	return {
		navigator: window.navigator,
		screen: window.screen,
		devicePixelRatio: window.devicePixelRatio,
		innerWidth: window.innerWidth,
		innerHeight: window.innerHeight,
		localStorage: storage,
		timezoneOffset: new Date().getTimezoneOffset(),
		randomUUID: () => crypto.randomUUID(),
	};
};

/**
 * The device ID: a UUID generated once and kept in local storage. HMRC asks
 * that it never expire and be regenerated only when the user deleted it.
 */
const deviceId = (env: BrowserEnvironment): string => {
	const stored = env.localStorage?.getItem(DEVICE_ID_STORAGE_KEY);
	if (stored && UUID.test(stored)) return stored;
	const fresh = env.randomUUID();
	env.localStorage?.setItem(DEVICE_ID_STORAGE_KEY, fresh);
	return fresh;
};

/** `UTC±hh:mm` for a `getTimezoneOffset()` value (minutes west of UTC). */
const timezone = (offsetMinutes: number): string => {
	const east = -offsetMinutes;
	const abs = Math.abs(east);
	const hh = String(Math.floor(abs / 60)).padStart(2, "0");
	const mm = String(abs % 60).padStart(2, "0");
	return `UTC${east < 0 ? "-" : "+"}${hh}:${mm}`;
};

/**
 * Collects the browser's part of the fraud prevention data at the moment the
 * user triggers an HMRC call. Post the result as JSON; the server reads it
 * with `parseBrowserFraudData` and builds the headers with
 * `buildWebAppViaServerHeaders`.
 *
 * Only the screen the window is on is visible to a page without the
 * Window Management permission, so `screens` has one entry.
 */
export const collectBrowserFraudData = (
	env: BrowserEnvironment = defaultEnvironment(),
): BrowserFraudData => {
	const screen: ScreenInfo = {
		width: env.screen.width,
		height: env.screen.height,
		scalingFactor: env.devicePixelRatio,
		colourDepth: env.screen.colorDepth,
	};
	return {
		jsUserAgent: env.navigator.userAgent,
		deviceId: deviceId(env),
		screens: [screen],
		windowSize: { width: env.innerWidth, height: env.innerHeight },
		timezone: timezone(env.timezoneOffset),
	};
};
