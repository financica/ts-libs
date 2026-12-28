import { HmrcValidationError, type HmrcValidationIssue } from "./errors.js";
import { isRecord } from "./http.js";

/**
 * HMRC fraud prevention headers for the `WEB_APP_VIA_SERVER` connection
 * method: a browser talks to our server, which calls HMRC.
 *
 * Specification: "Send fraud prevention data" v3.3 (27 January 2025),
 * https://developer.service.hmrc.gov.uk/guides/fraud-prevention/connection-method/web-app-via-server/
 * and the encoding rules in
 * https://developer.service.hmrc.gov.uk/guides/fraud-prevention/getting-it-right/.
 * Sending them is a legal requirement on every VAT (MTD) call: The Delivery of
 * Tax Information through Software (Ancillary Metadata) Regulations 2019
 * (SI 2019/360).
 *
 * Encoding, per "getting it right":
 * - header contents are US-ASCII; any other character is percent-encoded;
 * - a key-value structure is `k1=v1&k2=v2`, keys and values percent-encoded
 *   (RFC 3986), the `=` and `&` separators not;
 * - a list is `v1,v2`, values percent-encoded and never empty;
 * - a value that cannot be collected is left out (or sent empty) only after
 *   HMRC has agreed it; a placeholder such as `null` or `undefined` is never
 *   sent.
 */

/** The 16 headers `WEB_APP_VIA_SERVER` requires, in the specification's order. */
export const WEB_APP_VIA_SERVER_HEADERS = [
	"Gov-Client-Connection-Method",
	"Gov-Client-Browser-JS-User-Agent",
	"Gov-Client-Device-ID",
	"Gov-Client-Multi-Factor",
	"Gov-Client-Public-IP",
	"Gov-Client-Public-IP-Timestamp",
	"Gov-Client-Public-Port",
	"Gov-Client-Screens",
	"Gov-Client-Timezone",
	"Gov-Client-User-IDs",
	"Gov-Client-Window-Size",
	"Gov-Vendor-Forwarded",
	"Gov-Vendor-License-IDs",
	"Gov-Vendor-Product-Name",
	"Gov-Vendor-Public-IP",
	"Gov-Vendor-Version",
] as const;

export type FraudHeaderName = (typeof WEB_APP_VIA_SERVER_HEADERS)[number];

/** One screen of the originating device. */
export interface ScreenInfo {
	/** Pixels, a positive whole number. */
	width: number;
	height: number;
	/** Device pixel ratio: 1 on a standard screen, 2 on a high-density one. */
	scalingFactor: number;
	/** Bits. */
	colourDepth: number;
}

/**
 * What only the browser can know, collected when the user triggers the HMRC
 * call (`collectBrowserFraudData` from `@financica/hmrc-mtd-vat/browser`) and
 * posted to the server with the request.
 */
export interface BrowserFraudData {
	/** `navigator.userAgent`, as reported. */
	jsUserAgent: string;
	/** A UUID generated once and kept on the device (local storage). */
	deviceId: string;
	screens: ScreenInfo[];
	/** The browser window's inner size in pixels. */
	windowSize: { width: number; height: number };
	/** `UTC±hh:mm`. */
	timezone: string;
}

/** How the user proved a second factor to our application (not to HMRC). */
export type MultiFactorType = "TOTP" | "AUTH_CODE" | "OTHER";

export interface MultiFactorInfo {
	type: MultiFactorType;
	/** The last successful prompt for this factor. */
	timestamp: Date;
	/**
	 * Identifies the factor without revealing it: a salted hash of the phone
	 * number, an id linked to the TOTP secret. Same hash function on every call.
	 */
	uniqueReference: string;
}

/** One internet hop between TLS-terminating services. */
export interface ForwardedHop {
	/** The public IP the hop received the request on. */
	by: string;
	/** The public IP of the sender: the client on the first hop. */
	for: string;
}

/**
 * What the server knows. Leave a value out only where it cannot be collected
 * and HMRC has agreed (`agreedOmissions`): username-and-password sign-in has
 * no multi-factor, a product without licences has no licence ids.
 */
export interface ServerFraudData {
	/** The browser's public IP as our edge saw it. */
	clientPublicIp?: string | null | undefined;
	/** When `clientPublicIp` was collected (when the request reached our edge). */
	clientPublicIpTimestamp?: Date | null | undefined;
	/** The browser's public TCP source port, as our edge saw it. */
	clientPublicPort?: number | null | undefined;
	/**
	 * The user's identifiers in our application, keyed by account: the sign-in
	 * identifier (email) and any internal id, e.g. `{ financica: "usr_..." }`.
	 */
	userIds: Record<string, string>;
	multiFactor?: readonly MultiFactorInfo[] | null | undefined;
	/** Every TLS-terminating hop over the internet, client side first. */
	vendorForwarded?: readonly ForwardedHop[] | null | undefined;
	/** Hashed licence keys by software name; not the keys themselves. */
	vendorLicenseIds?: Record<string, string> | null | undefined;
	/** The product name marketed to users. */
	vendorProductName: string;
	/** The public IP our DNS name resolves to (edge, WAF or load balancer). */
	vendorPublicIp?: string | null | undefined;
	/** Versions of the software handling the request, by name. */
	vendorVersion: Record<string, string>;
}

export interface FraudHeaderOptions {
	/**
	 * Headers HMRC has agreed, after you contacted it, that you cannot collect.
	 * They are left out; any other missing value is refused.
	 */
	agreedOmissions?: readonly FraudHeaderName[];
}

const HEX = "0123456789ABCDEF";

/**
 * RFC 3986 percent-encoding: everything but the unreserved characters
 * `A-Z a-z 0-9 - . _ ~`, UTF-8 first. (`encodeURIComponent` leaves `!'()*`
 * alone, which RFC 3986 reserves.)
 */
export const percentEncode = (value: string): string =>
	encodeURIComponent(value).replace(
		/[!'()*]/g,
		(c) => `%${HEX[c.charCodeAt(0) >> 4]}${HEX[c.charCodeAt(0) & 15]}`,
	);

/**
 * A free-text header value such as the user agent: kept as reported, with
 * only what is not printable US-ASCII percent-encoded.
 */
const asciiOnly = (value: string): string =>
	Array.from(value)
		.map((c) => {
			const code = c.charCodeAt(0);
			return c.length === 1 && code >= 0x20 && code <= 0x7e
				? c
				: percentEncode(c);
		})
		.join("");

const keyValues = (pairs: readonly (readonly [string, string])[]) =>
	pairs.map(([k, v]) => `${percentEncode(k)}=${percentEncode(v)}`).join("&");

const recordKeyValues = (record: Record<string, string>) =>
	keyValues(Object.entries(record));

/**
 * Builds the 16 `WEB_APP_VIA_SERVER` headers from what the browser sent and
 * what the server knows, and validates them. Throws `HmrcValidationError`
 * listing every problem; never fills a gap with a placeholder.
 */
export const buildWebAppViaServerHeaders = (
	browser: BrowserFraudData,
	server: ServerFraudData,
	options: FraudHeaderOptions = {},
): Record<FraudHeaderName, string> => {
	const values: Partial<Record<FraudHeaderName, string>> = {
		"Gov-Client-Connection-Method": "WEB_APP_VIA_SERVER",
		"Gov-Client-Browser-JS-User-Agent": asciiOnly(browser.jsUserAgent),
		"Gov-Client-Device-ID": asciiOnly(browser.deviceId),
		"Gov-Client-Screens": browser.screens
			.map((s) =>
				keyValues([
					["width", String(s.width)],
					["height", String(s.height)],
					["scaling-factor", String(s.scalingFactor)],
					["colour-depth", String(s.colourDepth)],
				]),
			)
			.join(","),
		"Gov-Client-Timezone": asciiOnly(browser.timezone),
		"Gov-Client-User-IDs": recordKeyValues(server.userIds),
		"Gov-Client-Window-Size": keyValues([
			["width", String(browser.windowSize.width)],
			["height", String(browser.windowSize.height)],
		]),
		"Gov-Vendor-Product-Name": percentEncode(server.vendorProductName),
		"Gov-Vendor-Version": recordKeyValues(server.vendorVersion),
	};
	if (server.clientPublicIp) values["Gov-Client-Public-IP"] = server.clientPublicIp;
	if (server.clientPublicIpTimestamp) {
		// yyyy-MM-ddThh:mm:ss.sssZ, milliseconds included, UTC.
		values["Gov-Client-Public-IP-Timestamp"] =
			server.clientPublicIpTimestamp.toISOString();
	}
	if (server.clientPublicPort !== null && server.clientPublicPort !== undefined) {
		values["Gov-Client-Public-Port"] = String(server.clientPublicPort);
	}
	if (server.multiFactor && server.multiFactor.length > 0) {
		values["Gov-Client-Multi-Factor"] = server.multiFactor
			.map((factor) =>
				keyValues([
					["type", factor.type],
					["timestamp", factor.timestamp.toISOString()],
					["unique-reference", factor.uniqueReference],
				]),
			)
			.join(",");
	}
	if (server.vendorForwarded && server.vendorForwarded.length > 0) {
		values["Gov-Vendor-Forwarded"] = server.vendorForwarded
			.map((hop) =>
				keyValues([
					["by", hop.by],
					["for", hop.for],
				]),
			)
			.join(",");
	}
	if (server.vendorLicenseIds && Object.keys(server.vendorLicenseIds).length > 0) {
		values["Gov-Vendor-License-IDs"] = recordKeyValues(server.vendorLicenseIds);
	}
	if (server.vendorPublicIp) values["Gov-Vendor-Public-IP"] = server.vendorPublicIp;

	const headers = Object.fromEntries(
		WEB_APP_VIA_SERVER_HEADERS.flatMap((name) => {
			const value = values[name];
			return value === undefined ? [] : [[name, value]];
		}),
	) as Record<FraudHeaderName, string>;
	const issues = validateWebAppViaServerHeaders(headers, options);
	if (issues.length > 0) {
		throw new HmrcValidationError(
			"The fraud prevention headers are not valid",
			issues,
		);
	}
	return headers;
};

// ---------------------------------------------------------------------------
// Validation

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PERCENT_ENCODED = /^(?:[A-Za-z0-9\-._~]|%[0-9A-Fa-f]{2})*$/;
const PRINTABLE_ASCII = /^[\x20-\x7e]*$/;
const IP_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
/** At least `yyyy-MM-ddThh:mmZ`; seconds and milliseconds allowed. */
const MFA_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?Z$/;
const TIMEZONE = /^UTC[+-](0\d|1[0-4]):(00|15|30|45)$/;
const POSITIVE_INTEGER = /^[1-9]\d*$/;
const POSITIVE_NUMBER = /^(?:[1-9]\d*|0)(?:\.\d+)?$/;
const PLACEHOLDERS = new Set(["null", "undefined", "nan", "none", "unknown"]);

const IPV4 =
	/^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

const ipv4Private = (ip: string) => {
	const [a = 0, b = 0] = ip.split(".").map(Number);
	return (
		a === 0 ||
		a === 10 ||
		a === 127 ||
		(a === 100 && b >= 64 && b <= 127) ||
		(a === 169 && b === 254) ||
		(a === 172 && b >= 16 && b <= 31) ||
		(a === 192 && b === 168)
	);
};

/** `"public"`, `"private"` (RFC 1918, loopback, link-local, ULA) or `null` when not an IP. */
export const classifyIp = (value: string): "public" | "private" | null => {
	if (IPV4.test(value)) return ipv4Private(value) ? "private" : "public";
	if (!value.includes(":") || /[[\]/%\s]/.test(value)) return null;
	let host: string;
	try {
		host = new URL(`http://[${value}]/`).hostname.slice(1, -1).toLowerCase();
	} catch {
		return null;
	}
	const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(host);
	if (mapped?.[1]) return ipv4Private(mapped[1]) ? "private" : "public";
	if (/^::ffff:[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(host)) {
		const [hi = "0", lo = "0"] = host.slice(7).split(":");
		const n = (parseInt(hi, 16) << 16) | parseInt(lo, 16);
		const v4 = [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join(".");
		return ipv4Private(v4) ? "private" : "public";
	}
	if (host === "::" || host === "::1") return "private";
	const first = parseInt(host.split(":")[0] || "0", 16);
	if ((first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80) return "private";
	return "public";
};

const decode = (value: string): string | null => {
	if (!PERCENT_ENCODED.test(value)) return null;
	try {
		return decodeURIComponent(value);
	} catch {
		return null;
	}
};

/** Parses `k=v&k=v`; `null` when a key or value is not percent-encoded. */
const parseKeyValues = (value: string): Map<string, string> | null => {
	const map = new Map<string, string>();
	for (const pair of value.split("&")) {
		const eq = pair.indexOf("=");
		if (eq <= 0) return null;
		const key = decode(pair.slice(0, eq));
		const val = decode(pair.slice(eq + 1));
		if (key === null || val === null) return null;
		map.set(key, val);
	}
	return map;
};

/** Parses a list of key-value structures; `null` on an empty item or bad encoding. */
const parseList = (value: string): Map<string, string>[] | null => {
	const items = value.split(",");
	if (items.some((item) => item === "")) return null;
	const parsed = items.map(parseKeyValues);
	return parsed.every((item) => item !== null)
		? (parsed as Map<string, string>[])
		: null;
};

type Check = (value: string) => string | null;

const requireKeys = (map: Map<string, string>, keys: string[]) =>
	keys.find((key) => !map.get(key));

const checkIp =
	(what: string): Check =>
	(value) => {
		const kind = classifyIp(value);
		if (kind === null) return `${what} is not an IPv4 or IPv6 address`;
		if (kind === "private")
			return `${what} is a private, loopback or link-local address`;
		return null;
	};

const checkNonEmptyKeyValues: Check = (value) => {
	const map = parseKeyValues(value);
	if (!map)
		return "must be key=value pairs joined by &, keys and values percent-encoded";
	if (![...map.values()].some((v) => v !== ""))
		return "must carry at least one value";
	return null;
};

const CHECKS: Record<FraudHeaderName, Check> = {
	"Gov-Client-Connection-Method": (value) =>
		value === "WEB_APP_VIA_SERVER" ? null : "must be WEB_APP_VIA_SERVER",
	"Gov-Client-Browser-JS-User-Agent": () => null,
	"Gov-Client-Device-ID": (value) =>
		UUID.test(value)
			? null
			: "must be a UUID generated once and kept on the device",
	"Gov-Client-Multi-Factor": (value) => {
		const list = parseList(value);
		if (!list) return "must be a list of key=value structures, percent-encoded";
		for (const factor of list) {
			const missing = requireKeys(factor, [
				"type",
				"timestamp",
				"unique-reference",
			]);
			if (missing) return `each factor needs ${missing}`;
			if (!["TOTP", "AUTH_CODE", "OTHER"].includes(factor.get("type") ?? "")) {
				return "type must be TOTP, AUTH_CODE or OTHER";
			}
			if (!MFA_TIMESTAMP.test(factor.get("timestamp") ?? "")) {
				return "timestamp must be UTC, at least yyyy-MM-ddThh:mmZ";
			}
		}
		return null;
	},
	"Gov-Client-Public-IP": checkIp("the client public IP"),
	"Gov-Client-Public-IP-Timestamp": (value) =>
		IP_TIMESTAMP.test(value) && !Number.isNaN(Date.parse(value))
			? null
			: "must be a UTC timestamp yyyy-MM-ddThh:mm:ss.sssZ",
	"Gov-Client-Public-Port": (value) => {
		if (!POSITIVE_INTEGER.test(value) || Number(value) > 65_535) {
			return "must be a port between 1 and 65535";
		}
		if (value === "80" || value === "443") {
			return "must be the client's source port, not a server port";
		}
		return null;
	},
	"Gov-Client-Screens": (value) => {
		const list = parseList(value);
		if (!list) return "must be a list of key=value structures, percent-encoded";
		for (const screen of list) {
			const missing = requireKeys(screen, [
				"width",
				"height",
				"scaling-factor",
				"colour-depth",
			]);
			if (missing) return `each screen needs ${missing}`;
			if (
				!POSITIVE_INTEGER.test(screen.get("width") ?? "") ||
				!POSITIVE_INTEGER.test(screen.get("height") ?? "")
			) {
				return "width and height must be positive whole numbers";
			}
			const scaling = screen.get("scaling-factor") ?? "";
			if (!POSITIVE_NUMBER.test(scaling) || Number(scaling) <= 0) {
				return "scaling-factor must be a positive number";
			}
			if (!POSITIVE_INTEGER.test(screen.get("colour-depth") ?? "")) {
				return "colour-depth must be a positive whole number of bits";
			}
		}
		return null;
	},
	"Gov-Client-Timezone": (value) =>
		TIMEZONE.test(value) ? null : "must be UTC±hh:mm, such as UTC+01:00",
	"Gov-Client-User-IDs": checkNonEmptyKeyValues,
	"Gov-Client-Window-Size": (value) => {
		const map = parseKeyValues(value);
		if (!map) return "must be width=...&height=...";
		return POSITIVE_INTEGER.test(map.get("width") ?? "") &&
			POSITIVE_INTEGER.test(map.get("height") ?? "")
			? null
			: "width and height must be positive whole numbers";
	},
	"Gov-Vendor-Forwarded": (value) => {
		const list = parseList(value);
		if (!list)
			return "must be a list of by=...&for=... structures, percent-encoded";
		for (const hop of list) {
			const missing = requireKeys(hop, ["by", "for"]);
			if (missing) return `each hop needs ${missing}`;
			const problem =
				checkIp("by")(hop.get("by") ?? "") ??
				checkIp("for")(hop.get("for") ?? "");
			if (problem) return problem;
		}
		return null;
	},
	"Gov-Vendor-License-IDs": checkNonEmptyKeyValues,
	"Gov-Vendor-Product-Name": (value) =>
		decode(value) ? null : "must be percent-encoded and not empty",
	"Gov-Vendor-Public-IP": checkIp("the vendor public IP"),
	"Gov-Vendor-Version": checkNonEmptyKeyValues,
};

/** Values that are placeholders, at the top level or inside a key-value pair. */
const hasPlaceholder = (value: string) =>
	value
		.split(/[,&]/)
		.map((part) => part.slice(part.indexOf("=") + 1))
		.some((part) => PLACEHOLDERS.has((decode(part) ?? part).trim().toLowerCase()));

/**
 * Checks headers against the `WEB_APP_VIA_SERVER` specification: presence of
 * all 16, encoding, each header's format, and the cross-header rules (the
 * first forwarded hop is from the client's public IP to the vendor's public
 * IP). Header names match case-insensitively. Codes follow HMRC's Test API:
 * `MISSING_HEADER`, `EMPTY_HEADER`, `INVALID_HEADER`, and
 * `INCONSISTENT_HEADERS` for a cross-check.
 */
export const validateWebAppViaServerHeaders = (
	headers: Record<string, string>,
	options: FraudHeaderOptions = {},
): HmrcValidationIssue[] => {
	const agreed = new Set<string>(options.agreedOmissions ?? []);
	const byLower = new Map(
		Object.entries(headers).map(
			([name, value]) => [name.toLowerCase(), value] as const,
		),
	);
	const all: Record<string, string> = {};
	const issues: HmrcValidationIssue[] = [];
	for (const name of WEB_APP_VIA_SERVER_HEADERS) {
		const value = byLower.get(name.toLowerCase());
		if (value === undefined) {
			if (!agreed.has(name)) {
				issues.push({
					path: name,
					code: "MISSING_HEADER",
					message: "is required",
				});
			}
			continue;
		}
		if (value.trim() === "") {
			if (!agreed.has(name)) {
				issues.push({ path: name, code: "EMPTY_HEADER", message: "is empty" });
			}
			continue;
		}
		all[name] = value;
		if (!PRINTABLE_ASCII.test(value)) {
			issues.push({
				path: name,
				code: "INVALID_HEADER",
				message: "must be US-ASCII, other characters percent-encoded",
			});
			continue;
		}
		if (hasPlaceholder(value)) {
			issues.push({
				path: name,
				code: "INVALID_HEADER",
				message:
					"carries a placeholder; leave out a value HMRC agreed cannot be collected",
			});
			continue;
		}
		const problem = CHECKS[name](value);
		if (problem)
			issues.push({ path: name, code: "INVALID_HEADER", message: problem });
	}

	const forwarded = all["Gov-Vendor-Forwarded"];
	const firstHop = forwarded ? parseList(forwarded)?.[0] : undefined;
	if (firstHop) {
		const clientIp = all["Gov-Client-Public-IP"];
		const vendorIp = all["Gov-Vendor-Public-IP"];
		if (clientIp && firstHop.get("for") !== clientIp) {
			issues.push({
				path: "Gov-Vendor-Forwarded",
				code: "INCONSISTENT_HEADERS",
				message: "the first hop's for must be Gov-Client-Public-IP",
			});
		}
		if (vendorIp && firstHop.get("by") !== vendorIp) {
			issues.push({
				path: "Gov-Vendor-Forwarded",
				code: "INCONSISTENT_HEADERS",
				message: "the first hop's by must be Gov-Vendor-Public-IP",
			});
		}
	}
	return issues;
};

// ---------------------------------------------------------------------------
// Reading what the browser posted

const positiveInt = (value: unknown): number | undefined =>
	typeof value === "number" && Number.isInteger(value) && value > 0
		? value
		: undefined;

const stringMatching = (value: unknown, pattern: RegExp): string | undefined =>
	typeof value === "string" && pattern.test(value) ? value : undefined;

/**
 * Reads `BrowserFraudData` posted by the browser (untrusted JSON). Throws
 * `HmrcValidationError` naming each field that is missing or malformed.
 */
export const parseBrowserFraudData = (value: unknown): BrowserFraudData => {
	const issues: HmrcValidationIssue[] = [];
	const bad = (path: string, message: string) =>
		issues.push({ path, code: "INVALID_BROWSER_DATA", message });
	const json = isRecord(value) ? value : {};
	if (!isRecord(value)) bad("/", "must be an object");

	const jsUserAgent = stringMatching(json["jsUserAgent"], /\S/);
	if (!jsUserAgent) bad("/jsUserAgent", "must be the browser's user agent");
	const deviceId = stringMatching(json["deviceId"], UUID);
	if (!deviceId) bad("/deviceId", "must be a UUID");
	const timezone = stringMatching(json["timezone"], TIMEZONE);
	if (!timezone) bad("/timezone", "must be UTC±hh:mm");
	const rawWindow = isRecord(json["windowSize"]) ? json["windowSize"] : {};
	const windowWidth = positiveInt(rawWindow["width"]);
	const windowHeight = positiveInt(rawWindow["height"]);
	if (!windowWidth || !windowHeight) {
		bad("/windowSize", "width and height must be positive whole numbers");
	}
	const rawScreens = Array.isArray(json["screens"]) ? json["screens"] : [];
	if (rawScreens.length === 0) bad("/screens", "must list at least one screen");
	const screens: ScreenInfo[] = [];
	rawScreens.forEach((screen, index) => {
		const s = isRecord(screen) ? screen : {};
		const width = positiveInt(s["width"]);
		const height = positiveInt(s["height"]);
		const colourDepth = positiveInt(s["colourDepth"]);
		const scalingFactor = s["scalingFactor"];
		if (
			width &&
			height &&
			colourDepth &&
			typeof scalingFactor === "number" &&
			Number.isFinite(scalingFactor) &&
			scalingFactor > 0
		) {
			screens.push({ width, height, scalingFactor, colourDepth });
		} else {
			bad(
				`/screens/${index}`,
				"needs positive width, height, scalingFactor and colourDepth",
			);
		}
	});
	if (
		issues.length > 0 ||
		!jsUserAgent ||
		!deviceId ||
		!timezone ||
		!windowWidth ||
		!windowHeight
	) {
		throw new HmrcValidationError(
			"The browser fraud prevention data is not valid",
			issues,
		);
	}
	return {
		jsUserAgent,
		deviceId,
		timezone,
		screens,
		windowSize: { width: windowWidth, height: windowHeight },
	};
};
