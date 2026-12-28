# @financica/hmrc-mtd-vat

Zero-dependency TypeScript client for HMRC's **VAT (MTD) API 1.0**, the
Making Tax Digital route every VAT-registered UK business files its return by.

- **The return checked before it is sent.** The nine boxes in integer pence,
  refused locally with HMRC's own error codes when HMRC would refuse them:
  box 3 = box 1 + box 2, box 5 = |box 3 - box 4| (never negative), pence in
  boxes 1 to 5, whole pounds in boxes 6 to 9, the ranges of HMRC's OpenAPI
  specification.
- **Fraud prevention headers done to the letter.** The 16 headers of the
  `WEB_APP_VIA_SERVER` connection method, encoded as HMRC specifies
  (percent-encoded key-value structures and lists, UTC timestamps with
  milliseconds), validated, never filled with a placeholder. A browser entry
  point collects the device's part.
- **OAuth without surprises.** Authorisation URL with state (and PKCE if
  wanted), the callback's state checked, code exchange, single-use refresh.
- **Amounts in pence everywhere.** HMRC's JSON carries pounds; the client
  converts at the boundary and refuses a sub-penny value.
- **Sandbox tooling.** Test organisations with MTD VAT enrolment, HMRC's Test
  Fraud Prevention Headers API, and an end-to-end script.

## Install

```sh
npm install @financica/hmrc-mtd-vat
```

Requires Node >= 24 (uses the global `fetch` and Web Crypto).

## Usage

### Authorisation (OAuth 2.0)

```ts
import {
	buildAuthorizeUrl,
	createPkcePair,
	exchangeAuthorizationCode,
	parseAuthorizationCallback,
	refreshAccessToken,
} from "@financica/hmrc-mtd-vat";

const credentials = { clientId, clientSecret };
const { codeVerifier, codeChallenge } = await createPkcePair(); // optional at HMRC

// 1. Send the user to HMRC. Bind `state` (and the verifier) to their session.
const url = buildAuthorizeUrl({
	clientId,
	redirectUri: "https://app.example/internal/connect/hmrc/callback",
	state,
	codeChallenge,
	environment: "production",
});

// 2. On the callback: check the state, then exchange the code within 10 minutes.
const callback = parseAuthorizationCallback(request.url, state);
if (!callback.ok) return refused(callback.errorCode);
const tokens = await exchangeAuthorizationCode(
	credentials,
	{ code: callback.code, redirectUri, codeVerifier },
	{ environment: "production" },
);

// 3. Four hours later: refresh. The refresh token is single-use, so store
// the new one before using the new access token, one refresh at a time.
const next = await refreshAccessToken(credentials, storedRefreshToken, {
	environment: "production",
});
```

Access tokens last 4 hours; a refresh token works once and stops working 18
months after the grant, when the user must authorise again.

### Fraud prevention headers

In the browser, at the moment the user triggers the HMRC call:

```ts
import { collectBrowserFraudData } from "@financica/hmrc-mtd-vat/browser";

await fetch("/internal/hmrc/vat/submit", {
	method: "POST",
	body: JSON.stringify({ fraud: collectBrowserFraudData(), ...form }),
});
```

On the server:

```ts
import {
	buildWebAppViaServerHeaders,
	parseBrowserFraudData,
} from "@financica/hmrc-mtd-vat";

const headers = buildWebAppViaServerHeaders(parseBrowserFraudData(body.fraud), {
	clientPublicIp: edge.clientIp,
	clientPublicIpTimestamp: edge.receivedAt,
	clientPublicPort: edge.clientPort,
	userIds: { financica: user.id, email: user.email },
	multiFactor: [
		{ type: "TOTP", timestamp: user.lastTotpAt, uniqueReference: user.totpRef },
	],
	vendorForwarded: [{ by: edge.publicIp, for: edge.clientIp }],
	vendorLicenseIds: { financica: sha256(licenceKey) },
	vendorProductName: "Financica",
	vendorPublicIp: edge.publicIp,
	vendorVersion: { "financica-web": release },
});
```

`buildWebAppViaServerHeaders` throws `HmrcValidationError` listing every
problem. A value that cannot be collected (no MFA because users sign in with
a password only, no licence keys) is refused unless it is listed in
`agreedOmissions`, which is for omissions HMRC agreed after you contacted it;
the header is then left out, never sent with a placeholder.
`validateWebAppViaServerHeaders` checks any set of headers the same way.

### Filing a return

```ts
import { buildVatReturn, HmrcVatClient } from "@financica/hmrc-mtd-vat";

const vat = new HmrcVatClient({
	environment: "production",
	accessToken: () => tokenStore.current(),
	fraudPreventionHeaders: headers,
});

const [obligation] = await vat.getObligations(vrn, { status: "O" });

const draft = buildVatReturn({
	periodKey: obligation.periodKey, // from the obligation, never computed
	vatDueSales: 1_234_567, // pence
	vatDueAcquisitions: 0,
	vatReclaimedCurrPeriod: 345_678,
	totalValueSalesExVAT: 6_172_800, // whole pounds, in pence
	totalValuePurchasesExVAT: 1_728_300,
	totalValueGoodsSuppliedExVAT: 0,
	totalAcquisitionsExVAT: 0,
});

const receipt = await vat.submitReturn(vrn, { ...draft, finalised: true });
receipt.formBundleNumber; // "256660290587"
receipt.receiptId; // keep with the return as proof of submission

await vat.getReturn(vrn, obligation.periodKey); // the boxes, in pence
```

`finalised: true` is the user's declaration: show HMRC's declaration text
and record their agreement before sending it. `validateVatReturn` returns the
issues without throwing, for showing them on a form.

Also: `getLiabilities(vrn, { from, to })`, `getPayments(vrn, { from, to })`,
`getPenalties(vrn)`, `getFinancialDetails(vrn, penaltyChargeReference)`,
`getInformation(vrn)`. Every method takes `{ testScenario }` for HMRC's
sandbox `Gov-Test-Scenario` simulations. Obligations, liabilities and
payments come back as `[]` when HMRC answers 404 `NOT_FOUND` ("no associated
data is found"); in the sandbox that is any range outside a scenario's stub
dates.

## Errors

Per the repository's [conventions](../../CONVENTIONS.md):

- `HmrcError`: base; network failures, timeouts and bad arguments (`cause`
  set when wrapping).
- `HmrcApiError`: HMRC answered non-2xx, or 2xx with a body that is not the
  documented shape. `status`, `details` (the body), `code` (HMRC's error code,
  or the OAuth `error`), `errors` (the fields of an `INVALID_REQUEST`),
  `correlationId`, and `rateLimited` for a 429 (HMRC allows 3 requests a second
  per application). Branch on `code`, which HMRC keeps stable, not the message.
- `HmrcValidationError`: refused before sending, with `issues` (`path`, `code`,
  `message`).

## Sandbox

`HmrcSandboxClient` (application token from `clientCredentialsToken`) creates
test organisations (`createTestOrganisation(["mtd-vat"])`, the default, gives
a VRN with the MTD VAT enrolment and a Government Gateway user ID and
password) and calls HMRC's Test Fraud Prevention Headers API
(`validateFraudPreventionHeaders`, `getFraudPreventionFeedback("vat-mtd")` for the latest sandbox calls).

`bun scripts/sandbox-e2e.ts` runs the whole journey against the sandbox:
subscriptions, a test organisation, the fraud headers through HMRC's
validator, the OAuth grant (the sign-in walked headlessly by
`scripts/sandbox-sign-in.ts`, or by hand with `HMRC_MANUAL_SIGN_IN=1`),
obligations, a submission (its exact fraud headers checked by HMRC's
validator) read back, the optional endpoints, a refresh, and HMRC's header
feedback. The fraud headers carry this machine's real public IP. It reads `HMRC_CLIENT_ID`,
`HMRC_CLIENT_SECRET` and `HMRC_REDIRECT_URI`, never prints secrets, and exits
with 2 listing what to configure in the Developer Hub when the application
lacks a subscription or the redirect URI. The application needs subscriptions
to VAT (MTD) 1.0, Create Test User 1.0 and Test Fraud Prevention Headers 1.0.

## Limits

- One connection method, `WEB_APP_VIA_SERVER`. Batch or desktop methods need
  other headers.
- The browser collector reports the screen the window is on: other screens
  need the Window Management permission, which a page cannot assume.
- VAT Assist (MTD) and the agent authorisation API are not covered.

## Sources

- VAT (MTD) API 1.0 and its OpenAPI specification:
  https://developer.service.hmrc.gov.uk/api-documentation/docs/api/service/vat-api/1.0
  (specification read 28 December 2026).
- User-restricted endpoints (OAuth 2.0):
  https://developer.service.hmrc.gov.uk/api-documentation/docs/authorisation/user-restricted-endpoints
- Fraud prevention, version 3.3 (27 January 2025):
  https://developer.service.hmrc.gov.uk/guides/fraud-prevention/ , the
  `WEB_APP_VIA_SERVER` headers at
  https://developer.service.hmrc.gov.uk/guides/fraud-prevention/connection-method/web-app-via-server/
  and the encoding rules at
  https://developer.service.hmrc.gov.uk/guides/fraud-prevention/getting-it-right/ .
  Legal basis: The Delivery of Tax Information through Software (Ancillary
  Metadata) Regulations 2019 (SI 2019/360).
- Test Fraud Prevention Headers API 1.0 and Create Test User API 1.0, on the
  same Developer Hub.
- What each box holds: VAT Notice 700/12, section 3
  (https://www.gov.uk/guidance/how-to-fill-in-and-submit-your-vat-return-vat-notice-70012).
  Whole pounds in boxes 6 to 9 is the API specification's rule ("2 zeroed
  decimal places").
- The end-to-end service guide (production approval):
  https://developer.service.hmrc.gov.uk/guides/vat-mtd-end-to-end-service-guide/

## License

MIT
