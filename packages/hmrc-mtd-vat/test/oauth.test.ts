import { describe, expect, it } from "vitest";
import {
	buildAuthorizeUrl,
	clientCredentialsToken,
	createPkcePair,
	exchangeAuthorizationCode,
	HmrcApiError,
	HmrcError,
	parseAuthorizationCallback,
	refreshAccessToken,
} from "../src/index.js";
import { scripted } from "./helpers.js";

const credentials = { clientId: "client-1", clientSecret: "secret-1" };
const now = () => new Date("2026-12-28T10:00:00.000Z");

describe("buildAuthorizeUrl", () => {
	it("points the user at HMRC's sign-in with the state and scopes", () => {
		const url = new URL(
			buildAuthorizeUrl({
				clientId: "client-1",
				redirectUri: "https://app.example/internal/connect/hmrc/callback",
				state: "s-1",
			}),
		);
		expect(url.origin + url.pathname).toBe(
			"https://test-www.tax.service.gov.uk/oauth/authorize",
		);
		expect(Object.fromEntries(url.searchParams)).toEqual({
			response_type: "code",
			client_id: "client-1",
			scope: "read:vat write:vat",
			state: "s-1",
			redirect_uri: "https://app.example/internal/connect/hmrc/callback",
		});
		expect(url.search).not.toContain("secret");
	});

	it("adds a PKCE challenge and uses the production host when asked", async () => {
		const { codeVerifier, codeChallenge } = await createPkcePair();
		expect(codeVerifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
		const url = new URL(
			buildAuthorizeUrl({
				clientId: "c",
				redirectUri: "https://app.example/cb",
				state: "s",
				codeChallenge,
				environment: "production",
			}),
		);
		expect(url.host).toBe("www.tax.service.gov.uk");
		expect(url.searchParams.get("code_challenge_method")).toBe("S256");
		expect(url.searchParams.get("code_challenge")).toBe(codeChallenge);
	});

	it("refuses an empty state", () => {
		expect(() =>
			buildAuthorizeUrl({
				clientId: "c",
				redirectUri: "https://app.example/cb",
				state: " ",
			}),
		).toThrow(HmrcError);
	});
});

describe("parseAuthorizationCallback", () => {
	it("returns the code when the state matches", () => {
		expect(
			parseAuthorizationCallback(
				"https://app.example/cb?code=abc&state=s-1",
				"s-1",
			),
		).toEqual({ ok: true, code: "abc" });
	});

	it("returns the user's refusal", () => {
		expect(
			parseAuthorizationCallback(
				"https://app.example/cb?error=access_denied&error_description=user+denied+the+authorization&error_code=USER_DENIED_AUTHORIZATION&state=s-1",
				"s-1",
			),
		).toEqual({
			ok: false,
			error: "access_denied",
			errorCode: "USER_DENIED_AUTHORIZATION",
			errorDescription: "user denied the authorization",
		});
	});

	it("throws on a state it did not issue", () => {
		expect(() =>
			parseAuthorizationCallback(
				"https://app.example/cb?code=abc&state=x",
				"s-1",
			),
		).toThrow(HmrcError);
	});
});

describe("token endpoint", () => {
	const tokens = {
		access_token: "QGbWG8KckncuwwD4uYXgWxF4HQvuPmrmUqKgkpQP",
		token_type: "bearer",
		expires_in: 14400,
		refresh_token: "unJkSs5cvs8CS9E4DLvTkNhcRBq9BwUPm23cr3pF",
		scope: "read:vat write:vat",
	};

	it("exchanges a code, with the parameters in the body", async () => {
		const { fetch, requests } = scripted({ body: tokens });
		const result = await exchangeAuthorizationCode(
			credentials,
			{
				code: "abc",
				redirectUri: "https://app.example/cb",
				codeVerifier: "v".repeat(43),
			},
			{ fetch, now },
		);
		expect(result).toEqual({
			accessToken: tokens.access_token,
			refreshToken: tokens.refresh_token,
			expiresAt: new Date("2026-12-28T14:00:00.000Z"),
			scope: "read:vat write:vat",
		});
		expect(requests[0]?.url).toBe(
			"https://test-api.service.hmrc.gov.uk/oauth/token",
		);
		expect(requests[0]?.headers["Content-Type"]).toBe(
			"application/x-www-form-urlencoded",
		);
		expect(Object.fromEntries(new URLSearchParams(requests[0]?.body))).toEqual({
			client_id: "client-1",
			client_secret: "secret-1",
			grant_type: "authorization_code",
			redirect_uri: "https://app.example/cb",
			code: "abc",
			code_verifier: "v".repeat(43),
		});
	});

	it("refreshes with the single-use refresh token", async () => {
		const { fetch, requests } = scripted({ body: { ...tokens, scope: undefined } });
		const result = await refreshAccessToken(credentials, "old-refresh", {
			fetch,
			now,
		});
		expect(result.refreshToken).toBe(tokens.refresh_token);
		expect(new URLSearchParams(requests[0]?.body).get("grant_type")).toBe(
			"refresh_token",
		);
		expect(new URLSearchParams(requests[0]?.body).get("refresh_token")).toBe(
			"old-refresh",
		);
	});

	it("reports a spent refresh token as invalid_grant", async () => {
		const { fetch } = scripted({
			status: 400,
			body: {
				error: "invalid_grant",
				error_description: "refresh_token is invalid",
			},
		});
		const error = await refreshAccessToken(credentials, "spent", { fetch }).catch(
			(e: unknown) => e,
		);
		expect(error).toBeInstanceOf(HmrcApiError);
		expect(error).toMatchObject({ status: 400, code: "invalid_grant" });
	});

	it("gets an application token", async () => {
		const { fetch, requests } = scripted({
			body: {
				access_token: "app",
				token_type: "bearer",
				expires_in: 14400,
				scope: "",
			},
		});
		const result = await clientCredentialsToken(credentials, { fetch, now });
		expect(result.accessToken).toBe("app");
		expect(result.refreshToken).toBeUndefined();
		expect(new URLSearchParams(requests[0]?.body).get("grant_type")).toBe(
			"client_credentials",
		);
	});
});
