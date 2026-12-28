/**
 * Public entry point for @financica/companies-house-filing: accounts filing
 * through the Companies House XML Gateway.
 */

export {
	type AccountsSubmission,
	buildAccountsFormSubmission,
	buildAccountsSubmission,
} from "./accounts.js";
export {
	CompaniesHouseFilingClient,
	type CompaniesHouseFilingClientOptions,
	type FetchLike,
	type StatusPollResult,
	type SubmissionReceipt,
	type WaitOptions,
	XML_GATEWAY_URL,
} from "./client.js";
export {
	type CompanyNumberParts,
	type CompanyType,
	parseCompanyNumber,
} from "./company.js";
export {
	chMd5,
	type PresenterCredentials,
	presenterAuthentication,
} from "./credentials.js";
export {
	buildEnvelope,
	CH_GATEWAY_NS,
	type EnvelopeClass,
	type EnvelopeOptions,
	FORM_SUBMISSION_NS,
	GOVTALK_ENVELOPE_NS,
} from "./envelope.js";
export {
	CompaniesHouseFilingApiError,
	CompaniesHouseFilingError,
	CompaniesHouseFilingValidationError,
	CompaniesHouseGatewayError,
	type GovTalkError,
} from "./errors.js";
export { createTransactionIdGenerator, formatSubmissionNumber } from "./ids.js";
export {
	type GatewayResponse,
	parseGatewayResponse,
	parseSubmissionStatuses,
	type Rejection,
	type SubmissionStatus,
} from "./response.js";
export {
	buildGetSubmissionStatus,
	buildGetSubmissionStatusBody,
	buildStatusAck,
	type StatusQuery,
} from "./status.js";
