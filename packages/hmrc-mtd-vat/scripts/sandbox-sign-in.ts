/**
 * Walks HMRC's sandbox OAuth sign-in (test-www.tax.service.gov.uk: the
 * `/oauth/start` and `/oauth/whatYouWillNeed` interstitials, the
 * `/api-test-login/sign-in` test user form, the `/oauth/grantscope` consent)
 * with plain HTTP. For `scripts/sandbox-e2e.ts` only: HMRC may change the
 * journey without notice, and then the script falls back to a manual sign-in.
 */

export interface SandboxSignInUser {
	userId: string;
	password: string;
}

export type SignInRequest =
	| { method: "GET"; url: string }
	| { method: "POST"; url: string; body: string };

const unescape = (value: string) => value.replace(/&amp;/g, "&");

/**
 * The request that continues the journey from one HTML page: the page's form
 * (the one with a password field first, then any POST form that is not a
 * sign-out or language switch), filled with the test user's credentials where
 * asked; or, when the page has no form, its button-styled link ("Continue",
 * "Sign in"). `undefined` when the page offers neither.
 */
export const nextSignInRequest = (
	html: string,
	pageUrl: string,
	user: SandboxSignInUser,
): SignInRequest | undefined => {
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
				/method="post"/i.test(f.attrs) && !/sign-?out|language/i.test(f.attrs),
		);
	if (!form) {
		const link = /<a\b[^>]*\brole="button"[^>]*\bhref="([^"]+)"/i.exec(html)?.[1];
		return link
			? { method: "GET", url: new URL(unescape(link), pageUrl).toString() }
			: undefined;
	}
	const fields = new URLSearchParams();
	for (const input of form.inner.matchAll(/<(?:input|button)\b[^>]*>/gi)) {
		const tag = input[0];
		const name = /\bname="([^"]*)"/i.exec(tag)?.[1];
		if (!name) continue;
		const type = /\btype="([^"]*)"/i.exec(tag)?.[1]?.toLowerCase() ?? "text";
		const value = unescape(/\bvalue="([^"]*)"/i.exec(tag)?.[1] ?? "");
		if (type === "radio" || type === "checkbox") {
			if (/\bchecked\b/i.test(tag) && !fields.has(name)) {
				fields.set(name, value || "on");
			}
			continue;
		}
		if (type === "password") {
			fields.set(name, user.password);
		} else if (/user.?id|username/i.test(name)) {
			fields.set(name, user.userId);
		} else if (!fields.has(name)) {
			fields.set(name, value);
		}
	}
	const action = /\baction="([^"]*)"/i.exec(form.attrs)?.[1];
	return {
		method: "POST",
		url: new URL(action ? unescape(action) : pageUrl, pageUrl).toString(),
		body: fields.toString(),
	};
};

/**
 * Follows redirects from `start`, keeping cookies and continuing each page
 * with `nextSignInRequest`, and returns the URL HMRC redirects to once it is
 * on `redirectUri` (the callback, with `code` and `state`).
 */
export const signInHeadless = async (
	start: string,
	redirectUri: string,
	user: SandboxSignInUser,
	log: (line: string) => void = () => {},
): Promise<string> => {
	const cookies = new Map<string, string>();
	const cookieHeader = () => [...cookies].map(([k, v]) => `${k}=${v}`).join("; ");
	let request: SignInRequest = { method: "GET", url: start };
	for (let hop = 0; hop < 25; hop++) {
		if (request.url.startsWith(redirectUri)) return request.url;
		// oxlint-disable-next-line eslint/no-await-in-loop -- each step depends on the previous page
		const response: Response = await fetch(request.url, {
			method: request.method,
			redirect: "manual",
			headers: {
				Cookie: cookieHeader(),
				...(request.method === "POST"
					? { "Content-Type": "application/x-www-form-urlencoded" }
					: {}),
			},
			...(request.method === "POST" ? { body: request.body } : {}),
		});
		for (const line of response.headers.getSetCookie()) {
			const [pair = ""] = line.split(";");
			const eq = pair.indexOf("=");
			if (eq > 0)
				cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
		}
		log(
			`  ${request.method} ${new URL(request.url).pathname} -> ${response.status}`,
		);
		const location: string | null = response.headers.get("location");
		if (location) {
			request = { method: "GET", url: new URL(location, request.url).toString() };
			continue;
		}
		// oxlint-disable-next-line eslint/no-await-in-loop -- each step depends on the previous page
		const next = nextSignInRequest(await response.text(), request.url, user);
		if (!next) {
			throw new Error(
				`Nothing to continue with at ${new URL(request.url).pathname} (status ${response.status})`,
			);
		}
		request = next;
	}
	throw new Error("The sign-in journey did not reach the redirect URI in 25 steps");
};
