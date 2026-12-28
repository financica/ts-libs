/**
 * Public entry point for @financica/hmrc-mtd-vat: HMRC's VAT (MTD) API, its
 * OAuth, the nine-box return and the fraud prevention headers. The browser
 * collector is at `@financica/hmrc-mtd-vat/browser`.
 */

export { HmrcVatClient } from "./client.js";
export type {
	CallOptions,
	DateRange,
	FraudHeadersSource,
	HmrcVatClientOptions,
	ObligationsQuery,
} from "./client.js";
export { HmrcApiError, HmrcError, HmrcValidationError } from "./errors.js";
export type { HmrcFieldError, HmrcValidationIssue } from "./errors.js";
export {
	buildWebAppViaServerHeaders,
	classifyIp,
	parseBrowserFraudData,
	percentEncode,
	validateWebAppViaServerHeaders,
	WEB_APP_VIA_SERVER_HEADERS,
} from "./fraud-headers.js";
export type {
	BrowserFraudData,
	FraudHeaderName,
	FraudHeaderOptions,
	ForwardedHop,
	MultiFactorInfo,
	MultiFactorType,
	ScreenInfo,
	ServerFraudData,
} from "./fraud-headers.js";
export { HMRC_ENVIRONMENTS } from "./http.js";
export type {
	AccessTokenSource,
	FetchLike,
	HmrcEnvironment,
	HttpOptions,
} from "./http.js";
export {
	buildAuthorizeUrl,
	clientCredentialsToken,
	createPkcePair,
	exchangeAuthorizationCode,
	parseAuthorizationCallback,
	refreshAccessToken,
} from "./oauth.js";
export type {
	AuthorizationCallback,
	AuthorizeUrlInput,
	HmrcClientCredentials,
	HmrcTokens,
	HmrcVatScope,
	TokenOptions,
} from "./oauth.js";
export { HmrcSandboxClient } from "./sandbox.js";
export type {
	FraudHeadersFeedbackRequest,
	FraudHeadersFinding,
	FraudHeadersOutcome,
	FraudHeadersValidation,
	HmrcSandboxClientOptions,
	TestOrganisation,
} from "./sandbox.js";
export type * from "./types.js";
export {
	buildVatReturn,
	validateVatReturn,
	vatReturnRequestBody,
} from "./vat-return.js";
export type { VatReturn, VatReturnInput, VatReturnSubmission } from "./vat-return.js";
