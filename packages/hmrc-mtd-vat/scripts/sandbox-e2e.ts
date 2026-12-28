/**
 * End-to-end run against HMRC's sandbox: subscriptions, a test organisation
 * with MTD VAT, fraud prevention headers checked by HMRC, the OAuth grant,
 * obligations, a submitted return read back, the optional endpoints, a token
 * refresh, and HMRC's feedback on the headers of the calls just made.
 *
 *   HMRC_CLIENT_ID=... HMRC_CLIENT_SECRET=... \
 *   HMRC_REDIRECT_URI=http://localhost:9876/callback \
 *   bun scripts/sandbox-e2e.ts
 *
 * Environment:
 * - HMRC_CLIENT_ID, HMRC_CLIENT_SECRET: the sandbox application.
 * - HMRC_API_BASE_URL: default https://test-api.service.hmrc.gov.uk; refused
 *   if it is not a sandbox host.
 * - HMRC_REDIRECT_URI: a redirect URI registered on the application. Nothing
 *   needs to listen on it: the script stops at HMRC's redirect and reads the
 *   code from the Location header.
 * - HMRC_TEST_USER_ID, HMRC_TEST_PASSWORD, HMRC_TEST_VRN: reuse a test
 *   organisation instead of creating one.
 * - HMRC_MANUAL_SIGN_IN=1: skip the headless sign-in; the script prints the
 *   authorisation URL and waits for the callback URL to be pasted on stdin.
 *   It also falls back to this when the headless sign-in fails on a terminal.
 *
 * Secrets are never printed. Exit codes: 0 done, 2 blocked on Developer Hub
 * configuration, 1 anything else.
 */

import { createInterface } from "node:readline";
import {
	buildAuthorizeUrl,
	buildVatReturn,
	type BrowserFraudData,
	buildWebAppViaServerHeaders,
	clientCredentialsToken,
	createPkcePair,
	exchangeAuthorizationCode,
	HmrcApiError,
	HmrcSandboxClient,
	HmrcVatClient,
	parseAuthorizationCallback,
	refreshAccessToken,
	type ServerFraudData,
	validateWebAppViaServerHeaders,
} from "../src/index.js";

const env = (name: string) => process.env[name]?.trim() || undefined;
const required = (name: string) => {
	const value = env(name);
	if (!value) {
		console.error(`Set ${name}.`);
		process.exit(1);
	}
	return value;
};

const credentials = {
	clientId: required("HMRC_CLIENT_ID"),
	clientSecret: required("HMRC_CLIENT_SECRET"),
};
const baseUrl = env("HMRC_API_BASE_URL") ?? "https://test-api.service.hmrc.gov.uk";
if (!/^https:\/\/test-api\.service\.hmrc\.gov\.uk\/?$/.test(baseUrl)) {
	console.error(
		`Refusing to run against ${baseUrl}: this script is for the sandbox only.`,
	);
	process.exit(1);
}
const http = { environment: "sandbox" as const, baseUrl };

const step = (title: string) => console.log(`\n== ${title}`);
const blocked: string[] = [];

// -- 1. Application token and subscriptions ---------------------------------
step("Application token");
const appToken = await clientCredentialsToken(credentials, http);
console.log("ok, expires", appToken.expiresAt.toISOString());
const sandbox = new HmrcSandboxClient({ ...http, accessToken: appToken.accessToken });

const subscribed = async (api: string, probe: () => Promise<unknown>) => {
	try {
		await probe();
		console.log(`${api}: subscribed`);
		return true;
	} catch (error) {
		if (error instanceof HmrcApiError && error.code === "RESOURCE_FORBIDDEN") {
			console.log(`${api}: NOT subscribed (${error.message})`);
			blocked.push(`Subscribe the sandbox application to "${api}".`);
			return false;
		}
		throw error;
	}
};

step("Subscriptions (application-restricted probes)");
const canCreateUsers = await subscribed("Create Test User 1.0", () =>
	sandbox.listTestUserServices(),
);
const canValidateHeaders = await subscribed("Test Fraud Prevention Headers 1.0", () =>
	sandbox.validateFraudPreventionHeaders({}),
);

// -- 2. Fraud prevention headers --------------------------------------------
// The browser half as the collector would post it, and the server half as a
// deployment behind one TLS-terminating edge would know it. Documentation
// addresses (RFC 5737): HMRC's validator may warn that they are not real.
const browser: BrowserFraudData = {
	jsUserAgent:
		"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36",
	deviceId: "5f1b6a3e-2c1d-4e7a-9b8c-0d1e2f3a4b5c",
	screens: [{ width: 1920, height: 1080, scalingFactor: 1, colourDepth: 24 }],
	windowSize: { width: 1680, height: 945 },
	timezone: "UTC+00:00",
};
const server = (): ServerFraudData => ({
	clientPublicIp: "198.51.100.23",
	clientPublicIpTimestamp: new Date(),
	clientPublicPort: 52_413,
	userIds: { "financica-sandbox": "e2e-script" },
	multiFactor: [
		{
			type: "TOTP",
			timestamp: new Date(Date.now() - 60_000),
			uniqueReference:
				"c1a9e0b6f3d24f8a9e6b7c5d4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a9b8c7d6e5f",
		},
	],
	vendorForwarded: [{ by: "203.0.113.10", for: "198.51.100.23" }],
	vendorLicenseIds: {
		"financica-sandbox":
			"9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
	},
	vendorProductName: "Financica",
	vendorPublicIp: "203.0.113.10",
	vendorVersion: {
		"financica-web": "0.0.0-sandbox",
		"@financica/hmrc-mtd-vat": "0.1.0",
	},
});
const fraudHeaders = () => buildWebAppViaServerHeaders(browser, server());

step("Fraud prevention headers");
const local = validateWebAppViaServerHeaders(fraudHeaders());
console.log("local validator:", local.length === 0 ? "no issues" : local);
if (canValidateHeaders) {
	const verdict = await sandbox.validateFraudPreventionHeaders(fraudHeaders());
	console.log("HMRC validator:", verdict.code, "spec", verdict.specVersion);
	for (const f of [...verdict.errors, ...verdict.warnings]) {
		console.log(`  ${f.code}: ${f.message} [${f.headers.join(", ")}]`);
	}
}

// -- 3. Test organisation ----------------------------------------------------
step("Test organisation");
let user: { userId: string; password: string; vrn: string } | undefined;
if (env("HMRC_TEST_USER_ID") && env("HMRC_TEST_PASSWORD") && env("HMRC_TEST_VRN")) {
	user = {
		userId: required("HMRC_TEST_USER_ID"),
		password: required("HMRC_TEST_PASSWORD"),
		vrn: required("HMRC_TEST_VRN"),
	};
	console.log("reusing test organisation, VRN", user.vrn);
} else if (canCreateUsers) {
	const created = await sandbox.createTestOrganisation(["submit-vat-returns"]);
	if (!created.vrn) throw new Error("HMRC created the organisation without a VRN");
	user = { userId: created.userId, password: created.password, vrn: created.vrn };
	console.log(
		`created "${created.organisationName}", user ID ${created.userId}, VRN ${created.vrn}`,
	);
}

const redirectUri = env("HMRC_REDIRECT_URI");
if (!redirectUri) {
	blocked.push(
		"Set HMRC_REDIRECT_URI to a redirect URI registered on the application.",
	);
} else {
	step("Redirect URI");
	// HMRC answers 400 `redirect_uri is invalid` before any sign-in when the
	// URI is not one of the application's.
	const probe = await fetch(
		buildAuthorizeUrl({
			clientId: credentials.clientId,
			redirectUri,
			state: "probe",
			environment: "sandbox",
		}),
		{ redirect: "manual" },
	);
	const text = probe.status === 400 ? await probe.text() : "";
	if (/redirect_uri/.test(text)) {
		console.log(`${redirectUri}: NOT registered (${text})`);
		blocked.push(`Add the redirect URI ${redirectUri} to the sandbox application.`);
	} else {
		console.log(`${redirectUri}: accepted (authorize answered ${probe.status})`);
	}
}
if (!user || !redirectUri || blocked.length > 0) {
	step("Blocked");
	for (const item of blocked) console.log(`- ${item}`);
	process.exit(2);
}

// -- 4. OAuth grant ------------------------------------------------------------
step("OAuth authorisation code grant");
const state = crypto.randomUUID();
const pkce = await createPkcePair();
const authorizeUrl = buildAuthorizeUrl({
	clientId: credentials.clientId,
	redirectUri,
	scopes: ["read:vat", "write:vat"],
	state,
	codeChallenge: pkce.codeChallenge,
	environment: "sandbox",
});

/**
 * Walks HMRC's sandbox sign-in with plain HTTP: follows redirects, keeps
 * cookies, submits each page's form (filling the Government Gateway user ID
 * and password where asked), and stops at the redirect to `redirectUri`.
 * Best effort: HMRC may change the journey without notice; then sign in by
 * hand and pass HMRC_CALLBACK_URL.
 */
const headlessSignIn = async (start: string): Promise<string> => {
	const cookies = new Map<string, string>();
	const remember = (response: Response) => {
		for (const line of response.headers.getSetCookie()) {
			const [pair = ""] = line.split(";");
			const eq = pair.indexOf("=");
			if (eq > 0)
				cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
		}
	};
	const cookieHeader = () => [...cookies].map(([k, v]) => `${k}=${v}`).join("; ");
	let url = start;
	let method: "GET" | "POST" = "GET";
	let body: string | undefined;
	for (let hop = 0; hop < 25; hop++) {
		if (url.startsWith(redirectUri)) return url;
		// oxlint-disable-next-line eslint/no-await-in-loop -- each step depends on the previous redirect
		const response = await fetch(url, {
			method,
			redirect: "manual",
			headers: {
				Cookie: cookieHeader(),
				...(body
					? { "Content-Type": "application/x-www-form-urlencoded" }
					: {}),
			},
			...(body ? { body } : {}),
		});
		remember(response);
		const location = response.headers.get("location");
		console.log(`  ${method} ${new URL(url).pathname} -> ${response.status}`);
		if (location) {
			url = new URL(location, url).toString();
			method = "GET";
			body = undefined;
			continue;
		}
		// oxlint-disable-next-line eslint/no-await-in-loop -- each step depends on the previous page
		const html = await response.text();
		const forms = [...html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)].map(
			(m) => ({
				attrs: m[1] ?? "",
				inner: m[2] ?? "",
			}),
		);
		const form =
			forms.find((f) => /type="password"/i.test(f.inner)) ??
			forms.find(
				(f) =>
					/method="post"/i.test(f.attrs) &&
					!/sign-?out|language/i.test(f.attrs),
			);
		if (!form) {
			throw new Error(
				`No form to continue with at ${new URL(url).pathname} (status ${response.status})`,
			);
		}
		const fields = new URLSearchParams();
		for (const input of form.inner.matchAll(/<(?:input|button)\b[^>]*>/gi)) {
			const tag = input[0];
			const name = /\bname="([^"]*)"/i.exec(tag)?.[1];
			if (!name) continue;
			const type = /\btype="([^"]*)"/i.exec(tag)?.[1]?.toLowerCase() ?? "text";
			if (type === "radio" || type === "checkbox") {
				if (/\bchecked\b/i.test(tag) && !fields.has(name)) {
					fields.set(name, /\bvalue="([^"]*)"/i.exec(tag)?.[1] ?? "on");
				}
				continue;
			}
			if (type === "password") {
				fields.set(name, user.password);
			} else if (/user.?id|username/i.test(name)) {
				fields.set(name, user.userId);
			} else if (!fields.has(name)) {
				fields.set(
					name,
					/\bvalue="([^"]*)"/i.exec(tag)?.[1]?.replace(/&amp;/g, "&") ?? "",
				);
			}
		}
		const action =
			/\baction="([^"]*)"/i.exec(form.attrs)?.[1]?.replace(/&amp;/g, "&") ?? url;
		url = new URL(action, url).toString();
		method = "POST";
		body = fields.toString();
	}
	throw new Error("The sign-in journey did not reach the redirect URI in 25 steps");
};

const askForCallback = async (): Promise<string> => {
	console.log(
		`Sign in as user ID ${user.userId} (password from the test user) at:\n${authorizeUrl}\nthen paste the URL HMRC redirected to:`,
	);
	const rl = createInterface({ input: process.stdin });
	try {
		for await (const line of rl) {
			if (line.trim()) return line.trim();
		}
	} finally {
		rl.close();
	}
	throw new Error("No callback URL on stdin");
};

let callbackUrl: string;
if (env("HMRC_MANUAL_SIGN_IN")) {
	callbackUrl = await askForCallback();
} else {
	try {
		callbackUrl = await headlessSignIn(authorizeUrl);
		console.log("headless sign-in reached the redirect URI");
	} catch (error) {
		console.log(
			"headless sign-in failed:",
			error instanceof Error ? error.message : error,
		);
		if (!process.stdin.isTTY) process.exit(1);
		callbackUrl = await askForCallback();
	}
}
const callback = parseAuthorizationCallback(callbackUrl, state);
if (!callback.ok) {
	console.error(
		"HMRC refused the grant:",
		callback.errorCode,
		callback.errorDescription,
	);
	process.exit(1);
}
let tokens = await exchangeAuthorizationCode(
	credentials,
	{ code: callback.code, redirectUri, codeVerifier: pkce.codeVerifier },
	http,
);
console.log(
	"tokens ok, scope",
	tokens.scope,
	"expires",
	tokens.expiresAt.toISOString(),
);

// -- 5. VAT (MTD) ----------------------------------------------------------------
const vat = new HmrcVatClient({
	...http,
	accessToken: () => tokens.accessToken,
	fraudPreventionHeaders: fraudHeaders,
});

step("Obligations");
const open = await vat.getObligations(user.vrn, { status: "O" });
console.log(open);
const obligation = open[0];
if (!obligation) throw new Error("The test organisation has no open obligation");

step(`Submit return for ${obligation.periodKey}`);
const draft = buildVatReturn({
	periodKey: obligation.periodKey,
	vatDueSales: 1_234_567,
	vatDueAcquisitions: 0,
	vatReclaimedCurrPeriod: 345_678,
	totalValueSalesExVAT: 6_172_800,
	totalValuePurchasesExVAT: 1_728_300,
	totalValueGoodsSuppliedExVAT: 0,
	totalAcquisitionsExVAT: 0,
});
const receipt = await vat.submitReturn(user.vrn, { ...draft, finalised: true });
console.log(receipt);

step("Read the return back");
const stored = await vat.getReturn(user.vrn, obligation.periodKey);
const same = JSON.stringify(stored) === JSON.stringify(draft);
console.log(same ? "matches what was sent" : { sent: draft, stored });

step("Optional endpoints");
const today = new Date().toISOString().slice(0, 10);
const yearAgo = new Date(Date.now() - 360 * 86_400_000).toISOString().slice(0, 10);
const optional: [string, () => Promise<unknown>][] = [
	["liabilities", () => vat.getLiabilities(user.vrn, { from: yearAgo, to: today })],
	["payments", () => vat.getPayments(user.vrn, { from: yearAgo, to: today })],
	["information", () => vat.getInformation(user.vrn)],
	["penalties", () => vat.getPenalties(user.vrn)],
];
for (const [name, call] of optional) {
	try {
		// oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: HMRC allows 3 requests a second
		console.log(name, JSON.stringify(await call()).slice(0, 300));
	} catch (error) {
		console.log(
			name,
			"failed:",
			error instanceof HmrcApiError ? `${error.status} ${error.code}` : error,
		);
	}
}

step("Refresh (single-use refresh token)");
if (tokens.refreshToken) {
	tokens = await refreshAccessToken(credentials, tokens.refreshToken, http);
	console.log(
		"refreshed, obligations again:",
		(await vat.getObligations(user.vrn)).length,
	);
}

if (canValidateHeaders) {
	step("HMRC feedback on this run's VAT calls");
	for (const request of await sandbox.getFraudPreventionFeedback("vat-mtd")) {
		console.log(`${request.method} ${request.path}: ${request.code}`);
		for (const h of request.headers.filter(
			(x) => x.errors.length + x.warnings.length > 0,
		)) {
			console.log(`  ${h.header}: ${[...h.errors, ...h.warnings].join("; ")}`);
		}
	}
}
console.log(same ? "\nE2E passed." : "\nE2E finished with a mismatch.");
process.exit(same ? 0 : 1);
