import { GovTalkInputError } from "./errors.js";
import { GOVTALK_NAMESPACE, withIRmark } from "./irmark.js";

/**
 * GovTalk Envelope 2.0 messages for the HMRC Transaction Engine, as the
 * "Transaction Engine: Document Submission Protocol" developer guide (v2.0,
 * updated 15 August 2018, section 3) defines them, with the CT specifics of
 * "Corporation Tax Online: How to use the test service" (v1.4a). Element order
 * follows envelope-v2-0-HMRC.xsd (shipped with the CT600 RIM artefacts).
 */

/** The CT600 message class (CT test service guide v1.4a). */
export const CT600_CLASS = "HMRC-CT-CT600";

/**
 * "Test in live": the live service runs every validation but does not register
 * the return when the class carries this suffix (CT test service guide v1.4a).
 */
export const TEST_IN_LIVE_SUFFIX = "-TIL";

/**
 * Government Gateway user ID and password. The Transaction Engine
 * authenticates CT submissions at Authentication Level 1 with these, sent as
 * `Method` `clear` (Document Submission Protocol v2.0 sections 3.2.2, 3.2.3):
 * there is no other credential type for this service.
 */
export interface GovTalkCredentials {
	senderId: string;
	password: string;
	/**
	 * `Role` of the authentication block. The CT test service guide's example
	 * sends `principal`; the protocol guide leaves it out. Default `principal`.
	 */
	role?: string | null | undefined;
}

/** The software's identity in `GovTalkDetails/ChannelRouting/Channel`. */
export interface ChannelRouting {
	/** The four-digit vendor ID HMRC's Software Developer Support Team allocates (sent as `URI`). */
	vendorId: string;
	/** Product name. */
	product: string;
	/** Product version. */
	version: string;
}

/** Which Transaction Engine the message is for. */
export interface GovTalkTarget {
	/**
	 * `GatewayTest`: true for the External Test Service (must then be 1),
	 * false for live (0). DSP v2.0 Appendix D.
	 */
	gatewayTest: boolean;
}

export interface GovTalkKey {
	/** For CT600 the key is the company's `UTR`. */
	type: string;
	value: string;
}

export interface SubmissionRequestInput extends GovTalkTarget {
	/** The `IRenvelope` element (CT namespace `http://www.govtalk.gov.uk/taxation/CT/5`), as XML. */
	body: string;
	credentials: GovTalkCredentials;
	/** Enrolment keys; the CT schema requires the same `UTR` key in `IRheader/Keys`. */
	keys: readonly GovTalkKey[];
	channel: ChannelRouting;
	/** Defaults to `HMRC-CT-CT600`. */
	messageClass?: string | null | undefined;
	/** Append `-TIL` to the class: a live submission that is validated but not registered. */
	testInLive?: boolean | null | undefined;
	/** Upper-case hex, up to 32 characters ([0-9A-F]{0,32}); echoed in the replies. */
	transactionId?: string | null | undefined;
	/** Notification address for this submission (DSP v2.0 3.2.3). */
	emailAddress?: string | null | undefined;
	/**
	 * `ChannelRouting/Timestamp` (xsd:dateTime). The External Test Service and
	 * the LTS treat it as the current date, which lets a test file a period
	 * that ends in the future (CT test service guide v1.4a, "Testing future
	 * dates"). Never read from the clock here.
	 */
	timestamp?: string | null | undefined;
	/** Fill `IRenvelope/IRheader/IRmark` with the computed IRmark. Default true. */
	irmark?: boolean | null | undefined;
}

export interface PollRequestInput {
	correlationId: string;
	messageClass?: string | null | undefined;
	testInLive?: boolean | null | undefined;
	transactionId?: string | null | undefined;
}

export interface DeleteRequestInput {
	correlationId: string;
	/** `GatewayTest` 1 (test service) or 0 (live); omitted when absent, as DSP v2.0 allows. */
	gatewayTest?: boolean | null | undefined;
	messageClass?: string | null | undefined;
	testInLive?: boolean | null | undefined;
	transactionId?: string | null | undefined;
}

export interface DataRequestInput {
	credentials: GovTalkCredentials;
	/** `GatewayTest` 1 (test service) or 0 (live); omitted when absent, as DSP v2.0 allows. */
	gatewayTest?: boolean | null | undefined;
	messageClass?: string | null | undefined;
	testInLive?: boolean | null | undefined;
	transactionId?: string | null | undefined;
	/** Return the identifiers (UTR) of each submission. */
	includeIdentifiers?: boolean | null | undefined;
	/** `dd/mm/yyyy`, as DSP v2.0 3.9.3 requires. */
	startDate?: string | null | undefined;
	/** `hh:mm:ss`; needs `startDate`. */
	startTime?: string | null | undefined;
	/** `dd/mm/yyyy`; needs `startDate`. */
	endDate?: string | null | undefined;
	/** `hh:mm:ss`; needs `endDate`. */
	endTime?: string | null | undefined;
}

const normalize = (value: string | null | undefined): string | undefined =>
	value === null || value === undefined || value === "" ? undefined : value;

export const escapeXml = (value: string): string =>
	value.replace(/[&<>"']/g, (c) =>
		c === "&"
			? "&amp;"
			: c === "<"
				? "&lt;"
				: c === ">"
					? "&gt;"
					: c === '"'
						? "&quot;"
						: "&apos;",
	);

const element = (name: string, value: string | undefined): string =>
	value === undefined ? "" : `<${name}>${escapeXml(value)}</${name}>`;

function messageClass(input: {
	messageClass?: string | null | undefined;
	testInLive?: boolean | null | undefined;
}): string {
	const base = normalize(input.messageClass) ?? CT600_CLASS;
	return input.testInLive && !base.endsWith(TEST_IN_LIVE_SUFFIX)
		? `${base}${TEST_IN_LIVE_SUFFIX}`
		: base;
}

function hexId(name: string, value: string | null | undefined): string | undefined {
	const id = normalize(value);
	if (id !== undefined && !/^[0-9A-F]{1,32}$/.test(id)) {
		throw new GovTalkInputError(
			`${name} must be upper-case hex of at most 32 characters`,
		);
	}
	return id;
}

function dateTime(name: string, value: string | null | undefined): string | undefined {
	const v = normalize(value);
	if (
		v !== undefined &&
		!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/.test(v)
	) {
		throw new GovTalkInputError(`${name} must be an xsd:dateTime`);
	}
	return v;
}

function senderDetails(credentials: GovTalkCredentials, emailAddress?: string): string {
	if (!credentials.senderId || !credentials.password)
		throw new GovTalkInputError("Credentials need a sender ID and a password");
	const role = normalize(credentials.role) ?? "principal";
	return (
		"<SenderDetails><IDAuthentication>" +
		element("SenderID", credentials.senderId) +
		"<Authentication><Method>clear</Method>" +
		element("Role", role) +
		element("Value", credentials.password) +
		"</Authentication></IDAuthentication>" +
		element("EmailAddress", emailAddress) +
		"</SenderDetails>"
	);
}

function messageDetails(parts: {
	cls: string;
	qualifier: "request" | "poll";
	fn: "submit" | "delete" | "list";
	transactionId?: string | undefined;
	correlationId: string;
	gatewayTest?: boolean | null | undefined;
}): string {
	return (
		"<MessageDetails>" +
		element("Class", parts.cls) +
		element("Qualifier", parts.qualifier) +
		element("Function", parts.fn) +
		element("TransactionID", parts.transactionId) +
		`<CorrelationID>${escapeXml(parts.correlationId)}</CorrelationID>` +
		"<Transformation>XML</Transformation>" +
		(parts.gatewayTest === undefined || parts.gatewayTest === null
			? ""
			: element("GatewayTest", parts.gatewayTest ? "1" : "0")) +
		"</MessageDetails>"
	);
}

const open = `<?xml version="1.0" encoding="UTF-8"?>\n<GovTalkMessage xmlns="${GOVTALK_NAMESPACE}"><EnvelopeVersion>2.0</EnvelopeVersion>`;

/**
 * SUBMISSION_REQUEST (DSP v2.0 section 3.2): the return in the Body, the
 * sender's Gateway credentials, the UTR key and the software's channel
 * routing, with the IRmark computed over the finished Body.
 */
export function buildSubmissionRequest(input: SubmissionRequestInput): string {
	if (!/^\s*<(?:[\w.-]+:)?IRenvelope[\s>]/.test(input.body)) {
		throw new GovTalkInputError("The body must be a single IRenvelope element");
	}
	if (input.keys.length === 0)
		throw new GovTalkInputError("At least one key (UTR) is required");
	const channel = input.channel;
	if (!channel.vendorId || !channel.product || !channel.version) {
		throw new GovTalkInputError(
			"Channel routing needs the vendor ID, product name and version",
		);
	}
	const timestamp = dateTime("timestamp", input.timestamp);
	const xml =
		open +
		"<Header>" +
		messageDetails({
			cls: messageClass(input),
			qualifier: "request",
			fn: "submit",
			transactionId: hexId("transactionId", input.transactionId),
			correlationId: "",
			gatewayTest: input.gatewayTest,
		}) +
		senderDetails(input.credentials, normalize(input.emailAddress)) +
		"</Header><GovTalkDetails><Keys>" +
		input.keys
			.map(
				(key) =>
					`<Key Type="${escapeXml(key.type)}">${escapeXml(key.value)}</Key>`,
			)
			.join("") +
		"</Keys><ChannelRouting><Channel>" +
		element("URI", channel.vendorId) +
		element("Product", channel.product) +
		element("Version", channel.version) +
		"</Channel>" +
		element("Timestamp", timestamp) +
		"</ChannelRouting></GovTalkDetails><Body>" +
		input.body.trim() +
		"</Body></GovTalkMessage>";
	return input.irmark === false ? xml : withIRmark(xml);
}

/**
 * SUBMISSION_POLL (DSP v2.0 section 3.4): sent to the acknowledgement's
 * ResponseEndPoint, with the class of the original submission.
 */
export function buildPollRequest(input: PollRequestInput): string {
	return (
		open +
		"<Header>" +
		messageDetails({
			cls: messageClass(input),
			qualifier: "poll",
			fn: "submit",
			transactionId: hexId("transactionId", input.transactionId),
			correlationId: requireCorrelationId(input.correlationId),
		}) +
		"</Header><GovTalkDetails><Keys/></GovTalkDetails><Body/></GovTalkMessage>"
	);
}

/** DELETE_REQUEST (DSP v2.0 section 3.7): frees the Transaction Engine's copy of a response. */
export function buildDeleteRequest(input: DeleteRequestInput): string {
	return (
		open +
		"<Header>" +
		messageDetails({
			cls: messageClass(input),
			qualifier: "request",
			fn: "delete",
			transactionId: hexId("transactionId", input.transactionId),
			correlationId: requireCorrelationId(input.correlationId),
			gatewayTest: input.gatewayTest,
		}) +
		"<SenderDetails/></Header><GovTalkDetails><Keys/></GovTalkDetails><Body/></GovTalkMessage>"
	);
}

function listDate(name: string, value: string | null | undefined): string | undefined {
	const v = normalize(value);
	if (v !== undefined && !/^\d{2}\/\d{2}\/\d{4}$/.test(v))
		throw new GovTalkInputError(`${name} must be dd/mm/yyyy`);
	return v;
}
function listTime(name: string, value: string | null | undefined): string | undefined {
	const v = normalize(value);
	if (v !== undefined && !/^\d{2}:\d{2}:\d{2}$/.test(v))
		throw new GovTalkInputError(`${name} must be hh:mm:ss`);
	return v;
}

/** DATA_REQUEST (DSP v2.0 section 3.9): lists the submissions the Transaction Engine holds for these credentials. */
export function buildDataRequest(input: DataRequestInput): string {
	const startDate = listDate("startDate", input.startDate);
	const endDate = listDate("endDate", input.endDate);
	const startTime = listTime("startTime", input.startTime);
	const endTime = listTime("endTime", input.endTime);
	if ((startTime || endDate) && !startDate)
		throw new GovTalkInputError("startTime and endDate need startDate");
	if (endTime && !endDate) throw new GovTalkInputError("endTime needs endDate");
	const include =
		input.includeIdentifiers === null || input.includeIdentifiers === undefined
			? undefined
			: input.includeIdentifiers
				? "1"
				: "0";
	const body =
		element("IncludeIdentifiers", include) +
		element("StartDate", startDate) +
		element("StartTime", startTime) +
		element("EndDate", endDate) +
		element("EndTime", endTime);
	return (
		open +
		"<Header>" +
		messageDetails({
			cls: messageClass(input),
			qualifier: "request",
			fn: "list",
			transactionId: hexId("transactionId", input.transactionId),
			correlationId: "",
			gatewayTest: input.gatewayTest,
		}) +
		senderDetails(input.credentials) +
		"</Header><GovTalkDetails><Keys/></GovTalkDetails>" +
		(body === "" ? "<Body/>" : `<Body>${body}</Body>`) +
		"</GovTalkMessage>"
	);
}

function requireCorrelationId(value: string): string {
	if (!/^[0-9A-F]{1,32}$/.test(value))
		throw new GovTalkInputError(
			"correlationId must be the upper-case hex the Transaction Engine returned",
		);
	return value;
}
