# Changelog

## Unreleased

Fixes from an end-to-end run against HMRC's sandbox (2026-12-28).

- `HmrcSandboxClient.createTestOrganisation` creates the user with `mtd-vat` by default. `submit-vat-returns` is the pre-MTD VAT online enrolment: the VAT (MTD) API refused its VRN with 403 `CLIENT_OR_AGENT_NOT_AUTHORISED`.
- `getObligations`, `getLiabilities` and `getPayments` return `[]` when HMRC answers 404 `NOT_FOUND` ("no associated data is found") instead of throwing.
- `scripts/sandbox-e2e.ts`: the headless sign-in (now `scripts/sandbox-sign-in.ts`, tested) follows the button-styled links of HMRC's `/oauth/start` and `/oauth/whatYouWillNeed` pages; the read-back compares box by box, not HMRC's key order; liabilities and payments are also read on the sandbox's stub dates; the fraud headers carry the machine's real public IP and timezone, and HMRC's validator checks the exact headers of the submit call.

## 0.1.0

Initial release.

- `HmrcVatClient`: HMRC's VAT (MTD) API 1.0 for one user's token: obligations, submit and view a return, liabilities, payments, penalties, financial details and information. Amounts in and out are integer pence; the fraud prevention headers go on every call.
- `validateVatReturn`, `buildVatReturn`, `vatReturnRequestBody`: the nine-box return checked against HMRC's rules before it is sent (box 3 = 1 + 2, box 5 = |3 - 4| and never negative, pence in boxes 1 to 5, whole pounds in 6 to 9, the specification's ranges), with HMRC's own error codes.
- `buildAuthorizeUrl`, `parseAuthorizationCallback`, `exchangeAuthorizationCode`, `refreshAccessToken`, `clientCredentialsToken`, `createPkcePair`: OAuth 2.0 against HMRC, state checked on the callback, PKCE optional.
- `buildWebAppViaServerHeaders`, `validateWebAppViaServerHeaders`, `parseBrowserFraudData`: the 16 `WEB_APP_VIA_SERVER` fraud prevention headers, encoded per HMRC's specification, never with placeholders, omissions only where HMRC agreed them.
- `@financica/hmrc-mtd-vat/browser`: `collectBrowserFraudData`, the browser side (user agent, a persistent device ID, screen, window size, timezone).
- `HmrcSandboxClient`: sandbox test organisations (Create Test User) and HMRC's Test Fraud Prevention Headers API (validate and feedback).
- `scripts/sandbox-e2e.ts`: an end-to-end run against the sandbox.
