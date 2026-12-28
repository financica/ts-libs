import { type PresenterCredentials, presenterAuthentication } from "./credentials.js";
import { CompaniesHouseFilingValidationError } from "./errors.js";
import { assertTransactionId } from "./ids.js";
import { escapeXml, textElement } from "./xml.js";

/**
 * Namespace of the GovTalk envelope Companies House publishes as
 * `Egov_ch-v2-0.xsd` (http://xmlgw.companieshouse.gov.uk/v1-0/schema/), the
 * one every request example on the SchemaStatus page uses.
 */
export const GOVTALK_ENVELOPE_NS = "http://www.govtalk.gov.uk/CM/envelope";
/** Namespace of FormSubmission-v2-11.xsd. */
export const FORM_SUBMISSION_NS = "http://xmlgw.companieshouse.gov.uk/Header";
/** Namespace of GetSubmissionStatus-v2-9.xsd and GetStatusAck-v1-1.xsd. */
export const CH_GATEWAY_NS = "http://xmlgw.companieshouse.gov.uk";

/** The `<Class>` values this package sends (TIS v5.3 section 2.1). */
export type EnvelopeClass = "Accounts" | "GetSubmissionStatus" | "StatusAck";

export interface EnvelopeOptions {
	credentials: PresenterCredentials;
	/** Unique and increasing per session (see `createTransactionIdGenerator`). */
	transactionId: string;
	/**
	 * Sets `<GatewayTest>1</GatewayTest>`: the test service with test presenter
	 * credentials. Companies House's examples and developer guidance use `1`;
	 * TIS prose says "true", which the envelope schema (xsd:integer) rejects.
	 */
	test: boolean;
	/**
	 * The presenter's contact address. TIS v5.3 section 2.1 asks that it is
	 * always given; Companies House uses the latest one it received.
	 */
	emailAddress?: string | null | undefined;
}

// Egov_ch-v2-0.xsd, SenderDetails/EmailAddress.
const EMAIL = /^[A-Za-z0-9.\-_]{1,64}@[A-Za-z0-9.\-_]{1,64}$/;

/** Wrap a body element in the GovTalk envelope the XML Gateway accepts. */
export const buildEnvelope = (
	envelopeClass: EnvelopeClass,
	options: EnvelopeOptions,
	body: string,
): string => {
	const { senderId, value } = presenterAuthentication(options.credentials);
	const transactionId = assertTransactionId(options.transactionId);
	const email = options.emailAddress?.trim() || undefined;
	if (email !== undefined && !EMAIL.test(email)) {
		throw new CompaniesHouseFilingValidationError(
			"emailAddress",
			"must match the envelope schema's address pattern",
		);
	}
	return (
		`<?xml version="1.0" encoding="UTF-8"?>\n` +
		`<GovTalkMessage xmlns="${GOVTALK_ENVELOPE_NS}">` +
		`<EnvelopeVersion>1.0</EnvelopeVersion>` +
		`<Header><MessageDetails>` +
		`<Class>${escapeXml(envelopeClass)}</Class>` +
		`<Qualifier>request</Qualifier>` +
		`<TransactionID>${transactionId}</TransactionID>` +
		(options.test ? `<GatewayTest>1</GatewayTest>` : "") +
		`</MessageDetails><SenderDetails><IDAuthentication>` +
		`<SenderID>${senderId}</SenderID>` +
		`<Authentication><Method>clear</Method><Value>${value}</Value></Authentication>` +
		`</IDAuthentication>` +
		textElement("EmailAddress", email) +
		`</SenderDetails></Header>` +
		`<GovTalkDetails><Keys/></GovTalkDetails>` +
		`<Body>${body}</Body>` +
		`</GovTalkMessage>\n`
	);
};
