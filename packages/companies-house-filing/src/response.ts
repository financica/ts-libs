import { XMLParser } from "fast-xml-parser";
import { CompaniesHouseFilingApiError, type GovTalkError } from "./errors.js";

type Node = Record<string, unknown>;

const parser = new XMLParser({
	ignoreAttributes: false,
	attributeNamePrefix: "@_",
	removeNSPrefix: true,
	parseTagValue: false,
	trimValues: true,
	isArray: (name) => ["Error", "Status", "Reject", "Text"].includes(name),
});

const isNode = (value: unknown): value is Node =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const child = (node: unknown, name: string): unknown =>
	isNode(node) ? node[name] : undefined;

/** Text content of an element, or `undefined` when absent or empty. */
const text = (value: unknown): string | undefined => {
	const raw = isNode(value) ? value["#text"] : value;
	if (typeof raw !== "string" && typeof raw !== "number") return undefined;
	const trimmed = String(raw).trim();
	return trimmed === "" ? undefined : trimmed;
};

const list = (value: unknown): unknown[] =>
	Array.isArray(value) ? value : value === undefined || value === "" ? [] : [value];

/** Drop `undefined` values: an absent field is an absent key (CONVENTIONS.md). */
const compact = <T extends object>(value: T): T =>
	Object.fromEntries(
		Object.entries(value).filter(([, entry]) => entry !== undefined),
	) as T;

const ERROR_TYPES = new Set(["fatal", "recoverable", "business", "warning"]);

/** A GovTalk message as the gateway returned it, read without its namespace. */
export interface GatewayResponse {
	/** `<Class>` echoed back (empty for a message the gateway could not read). */
	class?: string | undefined;
	qualifier?:
		| "request"
		| "acknowledgement"
		| "response"
		| "poll"
		| "error"
		| undefined;
	transactionId?: string | undefined;
	/**
	 * `<GatewayTimestamp>`: when the gateway received the message, which TIS
	 * v5.3 section 2.1 makes the legal receipt time.
	 */
	gatewayTimestamp?: string | undefined;
	/** `<ResponseEndPoint>`: where to poll instead, when the gateway names one. */
	responseEndPoint?: string | undefined;
	/** `PollInterval` in seconds; `0` means stop polling this submission. */
	pollIntervalSeconds?: number | undefined;
	/** `<GovTalkErrors>`, warnings included. */
	errors: GovTalkError[];
	/** The first element inside `<Body>`, parsed, when there is one. */
	body?: { name: string; value: unknown } | undefined;
	raw: string;
}

const QUALIFIERS = new Set(["request", "acknowledgement", "response", "poll", "error"]);

/**
 * Read a GovTalk reply from the gateway. Namespaces are ignored: the gateway
 * answers in `http://www.govtalk.gov.uk/schemas/govtalk/govtalkheader`
 * (Egov_ch.xsd) while its request examples use the `CM/envelope` namespace.
 * Throws `CompaniesHouseFilingApiError` when the text is not a GovTalk message.
 */
export const parseGatewayResponse = (xml: string, status = 200): GatewayResponse => {
	let document: unknown;
	try {
		document = parser.parse(xml);
	} catch {
		throw new CompaniesHouseFilingApiError("Gateway reply is not XML", status, xml);
	}
	const message = child(document, "GovTalkMessage");
	if (!isNode(message)) {
		throw new CompaniesHouseFilingApiError(
			"Gateway reply is not a GovTalk message",
			status,
			xml,
		);
	}
	const details = child(child(message, "Header"), "MessageDetails");
	const endPoint = child(details, "ResponseEndPoint");
	const pollAttr = isNode(endPoint) ? endPoint["@_PollInterval"] : undefined;
	const pollIntervalSeconds =
		typeof pollAttr === "string" && /^\d+$/.test(pollAttr)
			? Number(pollAttr)
			: undefined;
	const qualifier = text(child(details, "Qualifier"));

	const errors: GovTalkError[] = list(
		child(child(child(message, "GovTalkDetails"), "GovTalkErrors"), "Error"),
	).flatMap((error) => {
		const type = text(child(error, "Type"));
		const numberText = text(child(error, "Number"));
		const texts = list(child(error, "Text")).flatMap((entry) => text(entry) ?? []);
		return [
			compact({
				raisedBy: text(child(error, "RaisedBy")) ?? "",
				number:
					numberText !== undefined && /^-?\d+$/.test(numberText)
						? Number(numberText)
						: undefined,
				// An unknown type is treated as fatal: it is not known to be harmless.
				type: (type !== undefined && ERROR_TYPES.has(type)
					? type
					: "fatal") as GovTalkError["type"],
				text: texts.join(" "),
			}),
		];
	});

	const bodyNode = child(message, "Body");
	const bodyEntry = isNode(bodyNode)
		? Object.entries(bodyNode).find(
				([key]) => !key.startsWith("@_") && key !== "#text",
			)
		: undefined;

	return compact({
		class: text(child(details, "Class")),
		qualifier:
			qualifier !== undefined && QUALIFIERS.has(qualifier)
				? (qualifier as GatewayResponse["qualifier"])
				: undefined,
		transactionId: text(child(details, "TransactionID")),
		gatewayTimestamp: text(child(details, "GatewayTimestamp")),
		responseEndPoint: text(endPoint),
		pollIntervalSeconds,
		errors,
		body:
			bodyEntry === undefined
				? undefined
				: { name: bodyEntry[0], value: bodyEntry[1] },
		raw: xml,
	});
};

/** One reject reason of a rejected submission. */
export interface Rejection {
	/** Companies House reject code, as given (`"3082"`). */
	code: string;
	description: string;
	instanceNumber?: string | undefined;
}

interface StatusBase {
	submissionNumber: string;
	companyNumber?: string | undefined;
	customerReference?: string | undefined;
	examiner?: { telephone: string; comment?: string | undefined } | undefined;
}

/**
 * One submission's status (GetSubmissionStatus-v2-9.xsd, `SubmissionStatus`).
 * An accepted submission may still carry `rejections`: TIS v5.3 section 2.6
 * says an accepted filing that left the record inconsistent reports the
 * inconsistencies in the reject elements.
 */
export type SubmissionStatus =
	| (StatusBase & { status: "accepted"; rejections: Rejection[] })
	| (StatusBase & {
			status: "rejected";
			rejections: Rejection[];
			rejectReference?: string | undefined;
	  })
	| (StatusBase & { status: "pending" })
	| (StatusBase & { status: "parked" })
	| (StatusBase & { status: "internal-failure"; rejections: Rejection[] });

const STATUS_CODES = {
	ACCEPT: "accepted",
	REJECT: "rejected",
	PENDING: "pending",
	PARKED: "parked",
	INTERNAL_FAILURE: "internal-failure",
} as const;

/**
 * Read the statuses of a `GetSubmissionStatus` reply. An empty list means no
 * submission matched ("No Transaction Found", TIS v5.3 section 2.5). A status
 * code outside the schema's list throws, rather than being guessed.
 */
export const parseSubmissionStatuses = (
	response: GatewayResponse,
): SubmissionStatus[] => {
	if (response.body === undefined) return [];
	if (response.body.name !== "SubmissionStatus") {
		throw new CompaniesHouseFilingApiError(
			`Expected SubmissionStatus in the reply body, got ${response.body.name}`,
			200,
			response.raw,
		);
	}
	return list(child(response.body.value, "Status")).flatMap(
		(entry): SubmissionStatus[] => {
			const submissionNumber = text(child(entry, "SubmissionNumber"));
			const code = text(child(entry, "StatusCode"));
			if (submissionNumber === undefined && code === undefined) return [];
			if (
				submissionNumber === undefined ||
				code === undefined ||
				!(code in STATUS_CODES)
			) {
				throw new CompaniesHouseFilingApiError(
					`Unreadable submission status (${submissionNumber ?? "?"}: ${code ?? "no code"})`,
					200,
					response.raw,
				);
			}
			const rejectionsNode = child(entry, "Rejections");
			const rejections: Rejection[] = list(child(rejectionsNode, "Reject")).map(
				(reject) =>
					compact({
						code: text(child(reject, "RejectCode")) ?? "",
						description: text(child(reject, "Description")) ?? "",
						instanceNumber: text(child(reject, "InstanceNumber")),
					}),
			);
			const examinerNode = child(entry, "Examiner");
			const telephone = text(child(examinerNode, "Telephone"));
			const base: StatusBase = compact({
				submissionNumber,
				companyNumber: text(child(entry, "CompanyNumber")),
				customerReference: text(child(entry, "CustomerReference")),
				examiner:
					telephone === undefined
						? undefined
						: compact({
								telephone,
								comment: text(child(examinerNode, "Comment")),
							}),
			});
			const status = STATUS_CODES[code as keyof typeof STATUS_CODES];
			switch (status) {
				case "accepted":
				case "internal-failure":
					return [{ ...base, status, rejections }];
				case "rejected":
					return [
						compact({
							...base,
							status,
							rejections,
							rejectReference: text(
								child(rejectionsNode, "RejectReference"),
							),
						}),
					];
				case "pending":
				case "parked":
					return [{ ...base, status }];
			}
		},
	);
};
