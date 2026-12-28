import { GovTalkParseError } from "./errors.js";
import { GOVTALK_NAMESPACE } from "./irmark.js";
import {
	childElements,
	namespaceOf,
	parseXml,
	textContent,
	type XmlElement,
} from "./xml.js";

/**
 * Typed reading of the messages the Transaction Engine sends back
 * ("Transaction Engine: Document Submission Protocol" v2.0, sections 3.3,
 * 3.5, 3.6, 3.8 and 3.10). HMRC's Local Test Service answers in the same
 * shapes.
 */

/** One `GovTalkErrors/Error`, or one `ErrorResponse/Error` of a business error Body (DSP v2.0 Appendix C). */
export interface GovTalkErrorEntry {
	/** `Gateway`, `Department`, `ChRIS`, `System`... as sent. */
	raisedBy: string;
	/** The published error code (DSP Appendix A; CT business rule codes such as 9204). */
	number?: number | undefined;
	/** `fatal`, `business`, `recoverable`, `warning`... as sent. */
	type: string;
	text: string[];
	location: string[];
}

interface MessageHeader {
	/** `MessageDetails/Class` as sent back. */
	messageClass: string;
	transactionId?: string | undefined;
	correlationId?: string | undefined;
	/** Where to send the next poll, delete or list, when given. */
	responseEndPoint?: string | undefined;
	/** Seconds to wait before polling again. */
	pollInterval?: number | undefined;
	gatewayTimestamp?: string | undefined;
	/** The whole message as received. */
	raw: string;
}

/** SUBMISSION_ACKNOWLEDGEMENT: accepted for processing, poll later. */
export interface AcknowledgementMessage extends MessageHeader {
	kind: "acknowledgement";
	correlationId: string;
}

/** HMRC's signed receipt in a successful CT submission response (Generic IRmark specification v1.2). */
export interface IRmarkReceipt {
	/** The IRmark HMRC computed, base64: the receipt's `dsig:DigestValue`. */
	digestValue?: string | undefined;
	/** The IRmark in base32 as quoted in the receipt message. */
	irmarkBase32?: string | undefined;
	/** The receipt's `Message` text. */
	message?: string | undefined;
	acceptedTime?: string | undefined;
}

/** SUBMISSION_RESPONSE: HMRC processed the return. */
export interface ResponseMessage extends MessageHeader {
	kind: "response";
	correlationId: string;
	/** The Body's content as received (a `SuccessResponse` for CT). */
	body: string;
	receipt?: IRmarkReceipt | undefined;
}

/** SUBMISSION_ERROR or a business error response. */
export interface ErrorMessage extends MessageHeader {
	kind: "error";
	/** `GovTalkDetails/GovTalkErrors`. */
	errors: GovTalkErrorEntry[];
	/** The `ErrorResponse` errors of the Body (schema and business rule failures). */
	businessErrors: GovTalkErrorEntry[];
}

/** DELETE_RESPONSE. */
export interface DeleteResponseMessage extends MessageHeader {
	kind: "delete-response";
}

export interface StatusRecord {
	timeStamp: string;
	correlationId: string;
	transactionId?: string | undefined;
	identifiers: { type: string; value: string }[];
	/** `SUBMISSION_ACKNOWLEDGE`, `SUBMISSION_ERROR` or `SUBMISSION_RESPONSE`. */
	status: string;
}

/** DATA_RESPONSE: submissions the Transaction Engine holds. */
export interface DataResponseMessage extends MessageHeader {
	kind: "data-response";
	records: StatusRecord[];
}

export type TransactionEngineMessage =
	| AcknowledgementMessage
	| ResponseMessage
	| ErrorMessage
	| DeleteResponseMessage
	| DataResponseMessage;

const ERROR_RESPONSE_NAMESPACE = "http://www.govtalk.gov.uk/CM/errorresponse";

function child(element: XmlElement | undefined, name: string): XmlElement | undefined {
	return element ? childElements(element, name)[0] : undefined;
}

function text(element: XmlElement | undefined, name: string): string | undefined {
	const found = child(element, name);
	if (!found) return undefined;
	const value = textContent(found).trim();
	return value === "" ? undefined : value;
}

function readErrors(container: XmlElement | undefined): GovTalkErrorEntry[] {
	if (!container) return [];
	return childElements(container, "Error").map((error) => {
		const number = text(error, "Number");
		const parsed = number === undefined ? undefined : Number.parseInt(number, 10);
		return {
			raisedBy: text(error, "RaisedBy") ?? "",
			number:
				parsed !== undefined && Number.isFinite(parsed) ? parsed : undefined,
			type: text(error, "Type") ?? "",
			text: childElements(error, "Text").map((t) => textContent(t).trim()),
			location: childElements(error, "Location").map((t) =>
				textContent(t).trim(),
			),
		};
	});
}

function readReceipt(body: XmlElement): IRmarkReceipt | undefined {
	const success = childElements(body, "SuccessResponse")[0];
	if (!success) return undefined;
	const receipt = child(success, "IRmarkReceipt");
	let digestValue: string | undefined;
	const visit = (element: XmlElement): void => {
		if (element.localName === "DigestValue" && digestValue === undefined)
			digestValue = textContent(element).trim();
		for (const c of childElements(element)) visit(c);
	};
	if (receipt) visit(receipt);
	const message = text(receipt, "Message");
	return {
		digestValue,
		irmarkBase32: message
			? /IRmark was:?\s*([A-Z2-7]{32})/.exec(message)?.[1]
			: undefined,
		message,
		acceptedTime: text(success, "AcceptedTime"),
	};
}

/**
 * Reads a message from the Transaction Engine (or the LTS). Throws
 * `GovTalkParseError` when the XML is malformed or is not a GovTalk message
 * with `MessageDetails/Class` and `Qualifier`.
 */
export function parseTransactionEngineMessage(xml: string): TransactionEngineMessage {
	const doc = parseXml(xml);
	const root = doc.root;
	if (
		root.localName !== "GovTalkMessage" ||
		namespaceOf(root) !== GOVTALK_NAMESPACE
	) {
		throw new GovTalkParseError(
			"Not a GovTalkMessage in the GovTalk envelope namespace",
		);
	}
	const details = child(child(root, "Header"), "MessageDetails");
	const messageClass = text(details, "Class");
	const qualifier = text(details, "Qualifier");
	const fn = text(details, "Function");
	if (!messageClass || !qualifier)
		throw new GovTalkParseError("MessageDetails lacks Class or Qualifier");
	const endPoint = child(details, "ResponseEndPoint");
	const pollAttribute = endPoint?.attributes.find(
		(a) => a.name === "PollInterval",
	)?.value;
	const pollInterval =
		pollAttribute === undefined ? undefined : Number.parseInt(pollAttribute, 10);
	const header: MessageHeader = {
		messageClass,
		transactionId: text(details, "TransactionID"),
		correlationId: text(details, "CorrelationID"),
		responseEndPoint: endPoint
			? textContent(endPoint).trim() || undefined
			: undefined,
		pollInterval:
			pollInterval !== undefined && Number.isFinite(pollInterval)
				? pollInterval
				: undefined,
		gatewayTimestamp: text(details, "GatewayTimestamp"),
		raw: xml,
	};
	const govTalkDetails = child(root, "GovTalkDetails");
	const body = child(root, "Body");
	const requireCorrelation = (): string => {
		if (!header.correlationId)
			throw new GovTalkParseError(
				`A ${qualifier} message without a CorrelationID`,
			);
		return header.correlationId;
	};

	// DSP v2.0 spells the qualifier both ways (3.3.3 "acknowledgment", 3.3.4 "acknowledgement").
	if (qualifier === "acknowledgement" || qualifier === "acknowledgment") {
		return {
			...header,
			kind: "acknowledgement",
			correlationId: requireCorrelation(),
		};
	}
	if (qualifier === "error") {
		const errorResponse = body
			? childElements(body, "ErrorResponse").find(
					(e) => namespaceOf(e) === ERROR_RESPONSE_NAMESPACE,
				)
			: undefined;
		return {
			...header,
			kind: "error",
			errors: readErrors(child(govTalkDetails, "GovTalkErrors")),
			businessErrors: readErrors(errorResponse),
		};
	}
	if (qualifier === "response") {
		if (fn === "delete") return { ...header, kind: "delete-response" };
		if (fn === "list") {
			const report = body ? child(body, "StatusReport") : undefined;
			const records = report
				? childElements(report, "StatusRecord").map((record) => ({
						timeStamp: text(record, "TimeStamp") ?? "",
						correlationId: text(record, "CorrelationID") ?? "",
						transactionId: text(record, "TransactionID"),
						identifiers: childElements(
							child(record, "Identifiers") ?? record,
							"Identifier",
						).map((id) => ({
							type:
								id.attributes.find((a) => a.name === "Type")?.value ??
								"",
							value: textContent(id).trim(),
						})),
						status: text(record, "Status") ?? "",
					}))
				: [];
			return { ...header, kind: "data-response", records };
		}
		return {
			...header,
			kind: "response",
			correlationId: requireCorrelation(),
			body: body ? doc.source.slice(body.startTagEnd, body.endTagStart) : "",
			receipt: body ? readReceipt(body) : undefined,
		};
	}
	throw new GovTalkParseError(`Unknown Qualifier ${qualifier}`);
}
