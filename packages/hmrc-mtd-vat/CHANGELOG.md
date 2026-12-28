# Changelog

## 0.1.0

Initial release.

- `HmrcVatClient`: HMRC's VAT (MTD) API 1.0 for one user's token: obligations, submit and view a return, liabilities, payments, penalties, financial details and information. Amounts in and out are integer pence; the fraud prevention headers go on every call.
- `validateVatReturn`, `buildVatReturn`, `vatReturnRequestBody`: the nine-box return checked against HMRC's rules before it is sent (box 3 = 1 + 2, box 5 = |3 - 4| and never negative, pence in boxes 1 to 5, whole pounds in 6 to 9, the specification's ranges), with HMRC's own error codes.
- `buildAuthorizeUrl`, `parseAuthorizationCallback`, `exchangeAuthorizationCode`, `refreshAccessToken`, `clientCredentialsToken`, `createPkcePair`: OAuth 2.0 against HMRC, state checked on the callback, PKCE optional.
- `buildWebAppViaServerHeaders`, `validateWebAppViaServerHeaders`, `parseBrowserFraudData`: the 16 `WEB_APP_VIA_SERVER` fraud prevention headers, encoded per HMRC's specification, never with placeholders, omissions only where HMRC agreed them.
- `@financica/hmrc-mtd-vat/browser`: `collectBrowserFraudData`, the browser side (user agent, a persistent device ID, screen, window size, timezone).
- `HmrcSandboxClient`: sandbox test organisations (Create Test User) and HMRC's Test Fraud Prevention Headers API (validate and feedback).
- `scripts/sandbox-e2e.ts`: an end-to-end run against the sandbox.
