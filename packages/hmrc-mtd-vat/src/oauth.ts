import { HmrcError } from "./errors.js";
import {
	apiBaseUrl,
	HMRC_ENVIRONMENTS,
	type HmrcEnvironment,
	type HttpOptions,
	send,
	ShapeReader,
} from "./http.js";

/**
 * OAuth 2.0 against HMRC, per
 * https://developer.service.hmrc.gov.uk/api-documentation/docs/authorisation/user-restricted-endpoints
 * (authorisation code grant, PKCE optional) and
 * https://developer.service.hmrc.gov.uk/api-documentation/docs/authorisation/application-restricted-endpoints
 * (client credentials).
 *
 * Lifetimes HMRC documents: the authorisation code is single-use and expires
 * after 10 minutes; an access token lasts 4 hours; a refresh token is
 * single-use (refreshing also ends the access token it belonged to) and stops
 * working 18 months after the user granted authority, when the user has to
 * authorise again.
 */

/** Scopes the VAT (MTD) API uses. */
export type HmrcVatScope = "read:vat" | "write:vat";

export interface HmrcClientCredentials {
	clientId: string;
	clientSecret: string;
}

export interface AuthorizeUrlInput {
	clientId: string;
	/** Must equal, character for character, a redirect URI on the HMRC application. */
	redirectUri: string;
	/** Default `["read:vat", "write:vat"]`. */
	scopes?: readonly string[];
	/**
	 * The CSRF state the callback must echo. Bind it to the user's session and
	 * compare on return; HMRC passes it back on success and on failure.
	 */
	state: string;
	/** A PKCE S256 challenge (see `createPkcePair`). Optional at HMRC. */
	codeChallenge?: string | null | undefined;
	/** Default `"sandbox"`. */
	environment?: HmrcEnvironment;
}

/** The URL to send the user to; HMRC never receives the client secret here. */
export const buildAuthorizeUrl = (input: AuthorizeUrlInput): string => {
	if (input.state.trim() === "") {
		throw new HmrcError("An OAuth state is required to protect the callback");
	}
	const url = new URL(HMRC_ENVIRONMENTS[input.environment ?? "sandbox"].authorizeUrl);
	url.searchParams.set("response_type", "code");
	url.searchParams.set("client_id", input.clientId);
	url.searchParams.set(
		"scope",
		(input.scopes ?? ["read:vat", "write:vat"]).join(" "),
	);
	url.searchParams.set("state", input.state);
	url.searchParams.set("redirect_uri", input.redirectUri);
	if (input.codeChallenge) {
		url.searchParams.set("code_challenge", input.codeChallenge);
		url.searchParams.set("code_challenge_method", "S256");
	}
	return url.toString();
};

const base64Url = (bytes: Uint8Array) =>
	btoa(String.fromCharCode(...bytes))
		.replace(/\+/g, "-")
		.replace(/\//g, "_")
		.replace(/=+$/, "");

/** A PKCE verifier (43 characters, inside HMRC's 43 to 128) and its S256 challenge. */
export const createPkcePair = async (): Promise<{
	codeVerifier: string;
	codeChallenge: string;
}> => {
	const codeVerifier = base64Url(crypto.getRandomValues(new Uint8Array(32)));
	const digest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(codeVerifier),
	);
	return { codeVerifier, codeChallenge: base64Url(new Uint8Array(digest)) };
};

/** What HMRC's redirect to the callback carried. */
export type AuthorizationCallback =
	| { ok: true; code: string }
	| {
			ok: false;
			/** Always `access_denied` per HMRC. */
			error: string;
			errorCode: string | undefined;
			errorDescription: string | undefined;
	  };

/**
 * Reads HMRC's redirect to the callback and checks its `state` against the
 * one issued. A mismatch or a missing state throws: it is a forged or replayed
 * callback, not a user's refusal.
 */
export const parseAuthorizationCallback = (
	callbackUrl: string | URL,
	expectedState: string,
): AuthorizationCallback => {
	const params = new URL(callbackUrl).searchParams;
	if (params.get("state") !== expectedState) {
		throw new HmrcError("The OAuth callback's state does not match the one issued");
	}
	const code = params.get("code");
	if (code) return { ok: true, code };
	return {
		ok: false,
		error: params.get("error") ?? "access_denied",
		errorCode: params.get("error_code") ?? undefined,
		errorDescription: params.get("error_description") ?? undefined,
	};
};

export interface HmrcTokens {
	accessToken: string;
	/** Absent on the client-credentials grant. */
	refreshToken: string | undefined;
	/** When the access token stops working, from HMRC's `expires_in`. */
	expiresAt: Date;
	/** Space-separated scopes, when HMRC states them. */
	scope: string | undefined;
}

const tokenRequest = async (
	options: HttpOptions & { now?: () => Date },
	form: Record<string, string>,
): Promise<HmrcTokens> => {
	const issuedAt = (options.now ?? (() => new Date()))();
	const { status, body } = await send(options, `${apiBaseUrl(options)}/oauth/token`, {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams(form).toString(),
	});
	const read = new ShapeReader("token response", status, body);
	const json = read.record(body, "body");
	return {
		accessToken: read.string(json["access_token"], "access_token"),
		refreshToken: read.optionalString(json["refresh_token"], "refresh_token"),
		expiresAt: new Date(
			issuedAt.getTime() + read.number(json["expires_in"], "expires_in") * 1000,
		),
		scope: read.optionalString(json["scope"], "scope"),
	};
};

export type TokenOptions = HttpOptions & {
	/** Clock used to turn `expires_in` into `expiresAt`. */
	now?: () => Date;
};

/** Exchanges the callback's code for tokens; do it within HMRC's 10 minutes. */
export const exchangeAuthorizationCode = (
	credentials: HmrcClientCredentials,
	input: {
		code: string;
		redirectUri: string;
		codeVerifier?: string | null | undefined;
	},
	options: TokenOptions = {},
): Promise<HmrcTokens> =>
	tokenRequest(options, {
		client_id: credentials.clientId,
		client_secret: credentials.clientSecret,
		grant_type: "authorization_code",
		redirect_uri: input.redirectUri,
		code: input.code,
		...(input.codeVerifier ? { code_verifier: input.codeVerifier } : {}),
	});

/**
 * Trades a refresh token for new tokens. The refresh token is single-use:
 * persist the returned `refreshToken` before using the new access token, and
 * serialise refreshes per grant (HMRC answers `invalid_request` to a second
 * refresh in flight and `invalid_grant` to a spent token).
 */
export const refreshAccessToken = (
	credentials: HmrcClientCredentials,
	refreshToken: string,
	options: TokenOptions = {},
): Promise<HmrcTokens> =>
	tokenRequest(options, {
		client_id: credentials.clientId,
		client_secret: credentials.clientSecret,
		grant_type: "refresh_token",
		refresh_token: refreshToken,
	});

/** An application token, for application-restricted endpoints (test users, header checks). */
export const clientCredentialsToken = (
	credentials: HmrcClientCredentials,
	options: TokenOptions = {},
): Promise<HmrcTokens> =>
	tokenRequest(options, {
		client_id: credentials.clientId,
		client_secret: credentials.clientSecret,
		grant_type: "client_credentials",
	});
