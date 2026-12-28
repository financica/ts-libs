import { parseCompanyNumber } from "./company.js";
import { buildEnvelope, CH_GATEWAY_NS, type EnvelopeOptions } from "./envelope.js";
import { assertSubmissionNumber } from "./ids.js";
import { escapeXml } from "./xml.js";

/**
 * Which submissions to ask about (TIS v5.3 section 2.5):
 * - `{ submissionNumber }`: that submission's current status, pending included
 *   (option 1, no acknowledgement needed);
 * - `{ companyNumber }`: completed submissions for one company not yet
 *   acknowledged, up to 20 (option 3);
 * - `{}`: every completed submission of the presenter not yet acknowledged,
 *   up to 20 (option 2).
 * Options 2 and 3 must be followed by `StatusAck`, or the next poll repeats
 * the same statuses.
 */
export type StatusQuery =
	| { submissionNumber: string; companyNumber?: undefined }
	| { companyNumber: string; submissionNumber?: undefined }
	| { submissionNumber?: undefined; companyNumber?: undefined };

/** The `<GetSubmissionStatus>` body (GetSubmissionStatus-v2-9.xsd). */
export const buildGetSubmissionStatusBody = (
	presenterId: string,
	query: StatusQuery,
): string => {
	let selector = "";
	if (query.submissionNumber !== undefined) {
		selector = `<SubmissionNumber>${assertSubmissionNumber(query.submissionNumber)}</SubmissionNumber>`;
	} else if (query.companyNumber !== undefined) {
		// GetSubmissionStatus takes the full 8-character number (CompanyNumberString).
		selector = `<CompanyNumber>${parseCompanyNumber(query.companyNumber).companyNumber}</CompanyNumber>`;
	}
	// PresenterID here is the presenter ID in clear, as in Companies House's
	// GetSubmissionStatus_request.xml example; only the envelope hashes it.
	return (
		`<GetSubmissionStatus xmlns="${CH_GATEWAY_NS}">${selector}` +
		`<PresenterID>${escapeXml(presenterId.trim())}</PresenterID></GetSubmissionStatus>`
	);
};

export const buildGetSubmissionStatus = (
	options: EnvelopeOptions,
	query: StatusQuery = {},
): string =>
	buildEnvelope(
		"GetSubmissionStatus",
		options,
		buildGetSubmissionStatusBody(options.credentials.presenterId, query),
	);

/**
 * The `StatusAck` message (GetStatusAck-v1-1.xsd): its root element is
 * `StatusAck` and so is its `<Class>` (TIS v5.3 section 2.5.1).
 */
export const buildStatusAck = (options: EnvelopeOptions): string =>
	buildEnvelope("StatusAck", options, `<StatusAck xmlns="${CH_GATEWAY_NS}"/>`);
