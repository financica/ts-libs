import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	buildSubmissionRequest,
	computeIRmark,
	GovTalkParseError,
	parseTransactionEngineMessage,
	TRANSACTION_ENGINE_ENDPOINTS,
	TransactionEngineApiError,
	TransactionEngineClient,
	TransactionEngineError,
} from "../src/govtalk/index.js";

const fixture = (name: string): string =>
	readFileSync(join(import.meta.dirname, "fixtures/govtalk", name), "utf8");

/** Samples of "Transaction Engine: Document Submission Protocol" v2.0 section 3, and replies recorded from HMRC's LTS 8.4. */
describe("parseTransactionEngineMessage", () => {
	it("reads an acknowledgement (DSP 3.3.4)", () => {
		const message = parseTransactionEngineMessage(
			fixture("dsp-acknowledgement.xml"),
		);
		expect(message).toMatchObject({
			kind: "acknowledgement",
			messageClass: "HMRC-SA-SA100",
			correlationId: "46DCD4CC7E194088B99857931C185829",
			pollInterval: 10,
			gatewayTimestamp: "2017-02-13T09:28:14.772",
		});
		expect(message.responseEndPoint).toBeUndefined();
	});

	it("reads a submission error (DSP 3.5.4)", () => {
		const message = parseTransactionEngineMessage(
			fixture("dsp-submission-error.xml"),
		);
		expect(message.kind).toBe("error");
		if (message.kind !== "error") return;
		expect(message.errors).toEqual([
			{
				raisedBy: "Gateway",
				number: 1020,
				type: "fatal",
				text: [expect.any(String)],
				location: [""],
			},
		]);
		expect(message.businessErrors).toEqual([]);
	});

	it("reads a business error with its ErrorResponse body (DSP 3.6.2.4, Appendix C)", () => {
		const message = parseTransactionEngineMessage(
			fixture("dsp-business-error.xml"),
		);
		if (message.kind !== "error") throw new Error(message.kind);
		expect(message.errors.map((e) => [e.raisedBy, e.number, e.type])).toEqual([
			["Department", 3001, "business"],
		]);
		expect(
			message.businessErrors.map((e) => [e.raisedBy, e.number, e.type]),
		).toEqual([["System", 5005, "business"]]);
		expect(message.businessErrors[0]?.location[0]).toMatch(
			/IRheader\[1\]\/MTR:Keys/,
		);
	});

	it("reads a delete response (DSP 3.8.4)", () => {
		expect(
			parseTransactionEngineMessage(fixture("dsp-delete-response.xml")),
		).toMatchObject({
			kind: "delete-response",
			correlationId: "291466B985C443AC90D6CA705DCA113F",
		});
	});

	it("reads a data response (DSP 3.10.4)", () => {
		const message = parseTransactionEngineMessage(fixture("dsp-data-response.xml"));
		if (message.kind !== "data-response") throw new Error(message.kind);
		expect(message.records).toEqual([
			{
				timeStamp: "30/01/2017 10:58:46",
				correlationId: "EDD8B2F6C21E4B5BAD43B3C085144549",
				transactionId: undefined,
				identifiers: [{ type: "UTR", value: "1234567890" }],
				status: "SUBMISSION_RESPONSE",
			},
			{
				timeStamp: "30/01/2017 10:59:09",
				correlationId: "3F051EA3BF8A47A4BB8A3EB37781201E",
				transactionId: undefined,
				identifiers: [{ type: "UTR", value: "1234567890" }],
				status: "SUBMISSION_RESPONSE",
			},
		]);
	});

	it("reads HMRC's IRmark receipt from a success response (IRmark tech pack example)", () => {
		const message = parseTransactionEngineMessage(
			fixture("irmarkexample-response.xml"),
		);
		if (message.kind !== "response") throw new Error(message.kind);
		expect(message.correlationId).toBe("21F036214BD4A8679D14CDF57EB55D23");
		expect(message.pollInterval).toBe(10);
		expect(message.responseEndPoint).toBe(
			"https://secure.dev.gateway.gov.uk/submission",
		);
		expect(message.receipt).toMatchObject({
			digestValue: "RPfWtxHeCZRcwfitnIJmK9xc4OQ=",
			irmarkBase32: "IT35NNYR3YEZIXGB7CWZZATGFPOFZYHE",
			acceptedTime: "2006-07-13T14:11:25.781",
		});
		expect(message.body).toContain("<SuccessResponse");
	});

	it("reads the LTS receipt for a CT600 and matches the submitted IRmark", () => {
		const message = parseTransactionEngineMessage(
			fixture("lts-ct600-success-response.xml"),
		);
		if (message.kind !== "response") throw new Error(message.kind);
		const mark = computeIRmark(fixture("lts-ct600-submission.xml"));
		expect(message.receipt?.digestValue).toBe(mark.base64);
		expect(message.receipt?.irmarkBase32).toBe(mark.base32);
	});

	it("reads LTS CT business rule failures by code", () => {
		const message = parseTransactionEngineMessage(
			fixture("lts-ct600-business-error-response.xml"),
		);
		if (message.kind !== "error") throw new Error(message.kind);
		expect(message.errors.map((e) => e.number)).toEqual([3001]);
		expect(message.businessErrors.map((e) => e.number)).toEqual([9204, 9214]);
	});

	it.each([
		["malformed XML", "<GovTalkMessage"],
		["another document", "<Other/>"],
		[
			"a message without a Qualifier",
			'<GovTalkMessage xmlns="http://www.govtalk.gov.uk/CM/envelope"><Header><MessageDetails><Class>X</Class></MessageDetails></Header></GovTalkMessage>',
		],
		[
			"an acknowledgement without a CorrelationID",
			fixture("dsp-acknowledgement.xml").replace(
				/<CorrelationID>[^<]*/,
				"<CorrelationID>",
			),
		],
	])("throws on %s", (_, xml) => {
		expect(() => parseTransactionEngineMessage(xml)).toThrow(GovTalkParseError);
	});
});

interface Call {
	url: string;
	body: string;
}

/** A fetch that answers each POST with the next canned reply. */
function scripted(replies: (string | Response | Error)[]): {
	fetch: typeof fetch;
	calls: Call[];
} {
	const calls: Call[] = [];
	const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
		calls.push({ url: String(url), body: String(init?.body) });
		const reply = replies.shift();
		if (reply === undefined) throw new Error("unexpected call");
		if (reply instanceof Error) throw reply;
		return reply instanceof Response ? reply : new Response(reply, { status: 200 });
	}) as typeof fetch;
	return { fetch: fetchFn, calls };
}

const submission = buildSubmissionRequest({
	body: fixture("ct600-minimal-irenvelope.xml"),
	gatewayTest: true,
	credentials: { senderId: "u", password: "p" },
	keys: [{ type: "UTR", value: "8596148860" }],
	channel: { vendorId: "0000", product: "Financica", version: "0.1.0" },
});

const acknowledgement = (endpoint: string, interval: number) =>
	fixture("dsp-acknowledgement.xml")
		.replace("<Class>HMRC-SA-SA100</Class>", "<Class>HMRC-CT-CT600</Class>")
		.replace(
			'<ResponseEndPoint PollInterval="10"></ResponseEndPoint>',
			`<ResponseEndPoint PollInterval="${interval}">${endpoint}</ResponseEndPoint>`,
		);

describe("TransactionEngineClient", () => {
	it("submits to the External Test Service and polls where the acknowledgement says, after its interval", async () => {
		const { fetch, calls } = scripted([
			acknowledgement(
				"https://test-transaction-engine.tax.service.gov.uk/poll",
				3,
			),
			acknowledgement(
				"https://test-transaction-engine.tax.service.gov.uk/poll",
				5,
			),
			fixture("lts-ct600-success-response.xml"),
		]);
		const waits: number[] = [];
		const client = new TransactionEngineClient({
			endpoint: "test",
			fetch,
			sleep: async (ms) => {
				waits.push(ms);
			},
		});
		const reply = await client.submitAndPoll(submission);
		expect(reply.kind).toBe("response");
		expect(waits).toEqual([3000, 5000]);
		expect(calls.map((c) => c.url)).toEqual([
			TRANSACTION_ENGINE_ENDPOINTS.test.submission,
			"https://test-transaction-engine.tax.service.gov.uk/poll",
			"https://test-transaction-engine.tax.service.gov.uk/poll",
		]);
		expect(calls[0]?.body).toBe(submission);
		expect(calls[1]?.body).toContain("<Qualifier>poll</Qualifier>");
		expect(calls[1]?.body).toContain(
			"<CorrelationID>46DCD4CC7E194088B99857931C185829</CorrelationID>",
		);
		expect(calls[1]?.body).toContain("<Class>HMRC-CT-CT600</Class>");
	});

	it("falls back to the configured poll URL when the acknowledgement names none", async () => {
		const { fetch, calls } = scripted([
			fixture("dsp-acknowledgement.xml"),
			fixture("dsp-business-error.xml"),
		]);
		const client = new TransactionEngineClient({
			endpoint: "live",
			fetch,
			sleep: async () => {},
		});
		const reply = await client.submitAndPoll(submission);
		expect(reply.kind).toBe("error");
		expect(calls[1]?.url).toBe(TRANSACTION_ENGINE_ENDPOINTS.live.poll);
	});

	it("gives up after maxPolls, keeping the last acknowledgement", async () => {
		const ack = acknowledgement("https://example.test/poll", 1);
		const { fetch } = scripted([ack, ack, ack]);
		const client = new TransactionEngineClient({
			endpoint: "test",
			fetch,
			sleep: async () => {},
			maxPolls: 2,
		});
		const error = await client.submitAndPoll(submission).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(TransactionEngineError);
		expect((error as TransactionEngineError).cause).toMatchObject({
			kind: "acknowledgement",
		});
	});

	it("deletes with GatewayTest 1 on the test service and lists with credentials", async () => {
		const { fetch, calls } = scripted([
			fixture("dsp-delete-response.xml"),
			fixture("dsp-data-response.xml"),
		]);
		const client = new TransactionEngineClient({ endpoint: "test", fetch });
		expect(
			(await client.delete({ correlationId: "291466B985C443AC90D6CA705DCA113F" }))
				.kind,
		).toBe("delete-response");
		expect(calls[0]?.body).toContain("<Function>delete</Function>");
		expect(calls[0]?.body).toContain("<GatewayTest>1</GatewayTest>");
		const listed = await client.list({
			credentials: { senderId: "u", password: "p" },
			includeIdentifiers: true,
		});
		expect(listed.kind).toBe("data-response");
		expect(calls[1]?.body).toContain("<Function>list</Function>");
		expect(calls.map((c) => c.url)).toEqual([
			TRANSACTION_ENGINE_ENDPOINTS.test.submission,
			TRANSACTION_ENGINE_ENDPOINTS.test.submission,
		]);
	});

	it("omits GatewayTest for a custom endpoint such as the LTS", async () => {
		const { fetch, calls } = scripted([fixture("dsp-delete-response.xml")]);
		const client = new TransactionEngineClient({
			endpoint: { submission: "http://localhost:5665/LTS/LTSPostServlet" },
			fetch,
		});
		await client.delete({ correlationId: "291466B985C443AC90D6CA705DCA113F" });
		expect(calls[0]?.body).not.toContain("GatewayTest");
	});

	it("throws TransactionEngineApiError on an HTTP error status", async () => {
		const { fetch } = scripted([
			new Response("Service Unavailable", { status: 503 }),
		]);
		const client = new TransactionEngineClient({ endpoint: "test", fetch });
		const error = await client.submit(submission).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(TransactionEngineApiError);
		expect((error as TransactionEngineApiError).status).toBe(503);
		expect((error as TransactionEngineApiError).details).toBe(
			"Service Unavailable",
		);
	});

	it("throws TransactionEngineApiError on a reply that is not a GovTalk message", async () => {
		const { fetch } = scripted([
			"Request Failed : Error initiating/processing the incoming message.",
		]);
		const client = new TransactionEngineClient({ endpoint: "test", fetch });
		const error = await client.submit(submission).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(TransactionEngineApiError);
		expect((error as TransactionEngineApiError).cause).toBeInstanceOf(
			GovTalkParseError,
		);
	});

	it("wraps network failures in TransactionEngineError", async () => {
		const failure = new TypeError("fetch failed");
		const { fetch } = scripted([failure]);
		const client = new TransactionEngineClient({ endpoint: "live", fetch });
		const error = await client.submit(submission).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(TransactionEngineError);
		expect(error).not.toBeInstanceOf(TransactionEngineApiError);
		expect((error as TransactionEngineError).cause).toBe(failure);
	});
});

/**
 * Against a running HMRC Local Test Service (scripts/lts-start.sh), when
 * `HMRC_LTS_URL` is set, for example
 * `HMRC_LTS_URL=http://localhost:5665/LTS/LTSPostServlet`. The LTS checks the
 * Body against the CT schema and business rules and recomputes the IRmark.
 */
const ltsUrl = process.env["HMRC_LTS_URL"];
describe.skipIf(!ltsUrl)("the HMRC Local Test Service", () => {
	it("accepts the minimal CT600 and confirms its IRmark", async () => {
		const client = new TransactionEngineClient({
			endpoint: { submission: ltsUrl ?? "" },
		});
		const reply = await client.submitAndPoll(submission);
		if (reply.kind !== "response") throw new Error(JSON.stringify(reply));
		expect(reply.receipt?.digestValue).toBe(computeIRmark(submission).base64);
	});
});
