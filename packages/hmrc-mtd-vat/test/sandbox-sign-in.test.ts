import { describe, expect, it } from "vitest";
import { nextSignInRequest } from "../scripts/sandbox-sign-in.js";

// Trimmed from the pages HMRC's sandbox served on 2026-12-28.
const user = { userId: "469591571159", password: "pw&=1" };
const base = "https://test-www.tax.service.gov.uk";

describe("nextSignInRequest", () => {
	it("follows a button-styled link when the page has no form", () => {
		const start = `<main><a role="button" draggable="false" class="govuk-button" data-module="govuk-button" href="/oauth/whatYouWillNeed?auth_id=abc&amp;state=x">Continue</a></main>`;
		expect(
			nextSignInRequest(start, `${base}/oauth/start?auth_id=abc`, user),
		).toEqual({
			method: "GET",
			url: `${base}/oauth/whatYouWillNeed?auth_id=abc&state=x`,
		});
	});

	it("fills the test user sign-in form", () => {
		const signIn = `<form action="/api-test-login/sign-in" method="POST" >
<input type="hidden" name="csrfToken" value="t-1"/>
<input type="hidden" name="continue" id="continue" value="/oauth/grantscope?auth_id=abc&amp;state=x">
<input class="govuk-input" id="userId" name="userId" type="text" required>
<input class="govuk-input" id="password" name="password" type="password" required>
<button id="submit" class="govuk-button" type="submit">Sign in</button>
</form>`;
		const next = nextSignInRequest(signIn, `${base}/api-test-login/sign-in`, user);
		expect(next?.method).toBe("POST");
		expect(next?.url).toBe(`${base}/api-test-login/sign-in`);
		const body = new URLSearchParams(next?.method === "POST" ? next.body : "");
		expect(Object.fromEntries(body)).toEqual({
			csrfToken: "t-1",
			continue: "/oauth/grantscope?auth_id=abc&state=x",
			userId: user.userId,
			password: user.password,
		});
	});

	it("submits the consent form, not the sign-out link", () => {
		const grant = `<a href="/sign-out">Sign out</a>
<form action="/oauth/grantscope" method="POST" class="form">
<input type="hidden" name="csrfToken" value="t-2"/>
<input type="hidden" name="auth_id" id="auth_id" value="abc">
<input type="hidden" name="state" id="state" value="x">
<button id="givePermission" type="submit" class="govuk-button">Give permission</button>
</form>`;
		const next = nextSignInRequest(
			grant,
			`${base}/oauth/grantscope?auth_id=abc`,
			user,
		);
		expect(next).toMatchObject({ method: "POST", url: `${base}/oauth/grantscope` });
		expect(next?.method === "POST" && next.body).toBe(
			"csrfToken=t-2&auth_id=abc&state=x",
		);
	});

	it("gives up on a page with neither a form nor a button link", () => {
		expect(
			nextSignInRequest("<p>Service unavailable</p>", base, user),
		).toBeUndefined();
	});
});
