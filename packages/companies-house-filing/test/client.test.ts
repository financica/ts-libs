import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	chMd5,
	CompaniesHouseFilingApiError,
	CompaniesHouseFilingClient,
	CompaniesHouseFilingError,
	CompaniesHouseGatewayError,
	type FetchLike,
	parseGatewayResponse,
	parseSubmissionStatuses,
	XML_GATEWAY_URL,
} from "../src/index.js";

const fixture = (name: string) =>
	readFileSync(join(import.meta.dirname, "fixtures", "responses", name), "utf8");
const ixbrl = readFileSync(join(import.meta.dirname, "fixtures", "accounts.xhtml"));

const credentials = { presenterId: "66666959263", authenticationCode: "QDW2SN0W8TR" };

const statusReply = (statuses: string) =>
	`<?xml version="1.0"?><GovTalkMessage xmlns="http://www.govtalk.gov.uk/schemas/govtalk/govtalkheader">` +
	`<EnvelopeVersion>1.0</EnvelopeVersion><Header><MessageDetails><Class>GetSubmissionStatus</Class>` +
	`<Qualifier>response</Qualifier><TransactionID>1</TransactionID></MessageDetails></Header>` +
	`<GovTalkDetails><Keys/></GovTalkDetails><Body><SubmissionStatus xmlns="http://xmlgw.companieshouse.gov.uk">${statuses}</SubmissionStatus></Body></GovTalkMessage>`;

const answering = (...bodies: (string | { status: number; body: string })[]) => {
	const requests: { url: string; body: string; headers: Record<string, string> }[] =
		[];
	const fetch: FetchLike = async (url, init) => {
		requests.push({ url, body: init.body, headers: init.headers });
		const next = bodies.shift() ?? "";
		const { status, body } =
			typeof next === "string" ? { status: 200, body: next } : next;
		return { ok: status < 300, status, text: async () => body };
	};
	return { fetch, requests };
};

const failing: FetchLike = async () => {
	throw new TypeError("fetch failed");
};

let counter = 0;
const client = (fetch: FetchLike) =>
	new CompaniesHouseFilingClient({
		credentials,
		test: true,
		emailAddress: "filings@example.co.uk",
		fetch,
		transactionId: () => String(++counter),
	});

const submission = {
	company: { number: "01234567", name: "TEST LIMITED", authenticationCode: "A1B2C3" },
	packageReference: "0012",
	submissionNumber: "00000A",
	dateSigned: "2026-12-20",
	ixbrl,
};

describe("parseGatewayResponse", () => {
	it("reads the gateway's own transport error (captured 2026-12-28)", () => {
		const parsed = parseGatewayResponse(fixture("gateway-no-request.xml"));
		expect(parsed.qualifier).toBe("error");
		expect(parsed.errors).toEqual([
			{
				raisedBy: "CH_XML_Gateway",
				number: 9999,
				type: "fatal",
				text: "No request XML",
			},
		]);
		expect(parsed.body).toBeUndefined();
	});

	it("reads an acknowledgement with its receipt time and poll interval", () => {
		const parsed = parseGatewayResponse(fixture("acknowledgement.xml"));
		expect(parsed).toMatchObject({
			class: "Accounts",
			qualifier: "acknowledgement",
			gatewayTimestamp: "2026-12-28T10:15:00-00:00",
			pollIntervalSeconds: 300,
			errors: [],
		});
	});

	it("refuses text that is not a GovTalk message", () => {
		expect(() =>
			parseGatewayResponse("<html><body>Bad gateway</body></html>", 200),
		).toThrow(CompaniesHouseFilingApiError);
	});
});

describe("parseSubmissionStatuses", () => {
	it("reads Companies House's example reply, rejection codes included", () => {
		const statuses = parseSubmissionStatuses(
			parseGatewayResponse(fixture("ch-example-status-response.xml")),
		);
		expect(statuses).toEqual([
			{
				submissionNumber: "ADEa17",
				status: "rejected",
				companyNumber: "SC987654",
				rejections: [
					{
						code: "3082",
						description: "Some reject text",
						instanceNumber: "1",
					},
					{
						code: "259",
						description: "Some reject text.",
						instanceNumber: "2",
					},
				],
			},
		]);
	});

	it("reads accepts, rejects and examiner notes from the longer example", () => {
		const statuses = parseSubmissionStatuses(
			parseGatewayResponse(fixture("ch-example-reject-response.xml")),
		);
		expect(statuses).toHaveLength(21);
		expect(statuses.slice(0, 5).map((entry) => entry.status)).toEqual([
			"rejected",
			"accepted",
			"accepted",
			"accepted",
			"rejected",
		]);
		expect(statuses[0]).toMatchObject({
			rejections: [{ code: "1", description: "Random Test mode rejection" }],
			examiner: { telephone: "Fred Blogs", comment: "See reject reason" },
		});
		expect(statuses[1]).toMatchObject({ rejections: [] });
	});

	it("reads pending, parked and internal failure", () => {
		const statuses = parseSubmissionStatuses(
			parseGatewayResponse(
				statusReply(
					["PENDING", "PARKED", "INTERNAL_FAILURE"]
						.map(
							(code, i) =>
								`<Status><SubmissionNumber>00000${i}</SubmissionNumber><StatusCode>${code}</StatusCode></Status>`,
						)
						.join(""),
				),
			),
		);
		expect(statuses).toEqual([
			{ submissionNumber: "000000", status: "pending" },
			{ submissionNumber: "000001", status: "parked" },
			{ submissionNumber: "000002", status: "internal-failure", rejections: [] },
		]);
	});

	it("is empty when no transaction matched", () => {
		expect(parseSubmissionStatuses(parseGatewayResponse(statusReply("")))).toEqual(
			[],
		);
		expect(
			parseSubmissionStatuses(
				parseGatewayResponse(
					statusReply("<Status><SubmissionNumber/><StatusCode/></Status>"),
				),
			),
		).toEqual([]);
	});

	it("refuses a status code outside the schema", () => {
		expect(() =>
			parseSubmissionStatuses(
				parseGatewayResponse(
					statusReply(
						"<Status><SubmissionNumber>000000</SubmissionNumber><StatusCode>MAYBE</StatusCode></Status>",
					),
				),
			),
		).toThrow(CompaniesHouseFilingApiError);
	});
});

describe("CompaniesHouseFilingClient", () => {
	it("posts the envelope as text/xml and returns the receipt", async () => {
		const { fetch, requests } = answering(fixture("acknowledgement.xml"));
		const receipt = await client(fetch).submitAccounts(submission);
		expect(requests).toHaveLength(1);
		expect(requests[0]?.url).toBe(XML_GATEWAY_URL);
		expect(requests[0]?.headers["Content-Type"]).toBe("text/xml; charset=UTF-8");
		expect(requests[0]?.body).toContain(
			`<SenderID>${chMd5(credentials.presenterId)}</SenderID>`,
		);
		expect(receipt).toMatchObject({
			submissionNumber: "00000A",
			receivedAt: "2026-12-28T10:15:00-00:00",
			pollIntervalSeconds: 300,
			warnings: [],
		});
		expect(receipt.request).toBe(requests[0]?.body);
	});

	it("throws the gateway's transport errors, flagging authentication failures", async () => {
		const reply = fixture("gateway-no-request.xml")
			.replace("<Number>9999</Number>", "<Number>502</Number>")
			.replace("No request XML", "Authorisation Failure");
		const { fetch } = answering(reply);
		const error = await client(fetch)
			.submitAccounts(submission)
			.catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(CompaniesHouseGatewayError);
		expect(error).toMatchObject({ status: 200, authenticationFailed: true });
	});

	it("wraps HTTP errors and network failures", async () => {
		const { fetch } = answering({ status: 503, body: "Service Unavailable" });
		await expect(client(fetch).getSubmissionStatus()).rejects.toMatchObject({
			name: "CompaniesHouseFilingApiError",
			status: 503,
		});
		const error = await client(failing)
			.getSubmissionStatus()
			.catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(CompaniesHouseFilingError);
		expect(error).toMatchObject({ cause: expect.any(TypeError) });
	});

	it("polls one submission until it leaves pending", async () => {
		const pending = statusReply(
			"<Status><SubmissionNumber>00000A</SubmissionNumber><StatusCode>PENDING</StatusCode></Status>",
		);
		const accepted = statusReply(
			"<Status><SubmissionNumber>00000A</SubmissionNumber><StatusCode>ACCEPT</StatusCode><CompanyNumber>01234567</CompanyNumber></Status>",
		);
		const { fetch, requests } = answering(pending, pending, accepted);
		const status = await client(fetch).waitForSubmission("00000A", {
			intervalMs: 1,
		});
		expect(status).toEqual({
			submissionNumber: "00000A",
			status: "accepted",
			companyNumber: "01234567",
			rejections: [],
		});
		expect(requests).toHaveLength(3);
		for (const request of requests) {
			expect(request.body).toContain(
				"<SubmissionNumber>00000A</SubmissionNumber>",
			);
		}
		// Each poll is its own session with its own transaction ID.
		const ids = requests.map(
			(request) => /<TransactionID>(\d+)</.exec(request.body)?.[1],
		);
		expect(new Set(ids).size).toBe(3);
	});

	it("stops waiting at the timeout", async () => {
		const pending = statusReply(
			"<Status><SubmissionNumber>00000A</SubmissionNumber><StatusCode>PENDING</StatusCode></Status>",
		);
		const { fetch } = answering(pending, pending);
		await expect(
			client(fetch).waitForSubmission("00000A", {
				intervalMs: 50,
				timeoutMs: 10,
			}),
		).rejects.toThrow(/still pending/);
	});

	it("reads 8026 on a presenter- or company-wide poll as nothing completed", async () => {
		const noDocuments = fixture("status-no-documents.xml");
		const { fetch } = answering(noDocuments, noDocuments);
		const api = client(fetch);
		expect(await api.getSubmissionStatus()).toMatchObject({
			statuses: [],
			response: noDocuments,
		});
		expect(
			(await api.getSubmissionStatus({ companyNumber: "01234567" })).statuses,
		).toEqual([]);
	});

	it("keeps 8026 an error on a poll by submission number", async () => {
		const { fetch } = answering(fixture("status-no-documents.xml"));
		await expect(
			client(fetch).getSubmissionStatus({ submissionNumber: "00000A" }),
		).rejects.toBeInstanceOf(CompaniesHouseGatewayError);
	});

	it("reads 8023 as no submission found, and waitForSubmission as unknown", async () => {
		const notFound = fixture("status-no-documents.xml")
			.replace("<Number>8026</Number>", "<Number>8023</Number>")
			.replace(
				"No Documents in an accepted or rejected state",
				"No Documents Found",
			);
		const { fetch } = answering(notFound, notFound);
		const api = client(fetch);
		expect((await api.getSubmissionStatus()).statuses).toEqual([]);
		expect(
			await api.waitForSubmission("00000A", { intervalMs: 1 }),
		).toBeUndefined();
	});

	it("flags 504 as rate limited, not as a result", async () => {
		const { fetch } = answering(fixture("too-many-requests.xml"));
		const error = await client(fetch)
			.getSubmissionStatus({ submissionNumber: "00000A" })
			.catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(CompaniesHouseGatewayError);
		expect(error).toMatchObject({
			rateLimited: true,
			authenticationFailed: false,
			errors: [
				{
					raisedBy: "CH_XML_Gateway",
					number: 504,
					type: "fatal",
					text: "Too many requests submitted",
				},
			],
		});
	});

	it("acknowledges a presenter-wide poll with StatusAck", async () => {
		const { fetch, requests } = answering(
			fixture("ch-example-reject-response.xml"),
			statusReply(""),
		);
		const api = client(fetch);
		const { statuses } = await api.getSubmissionStatus();
		expect(statuses).toHaveLength(21);
		await api.acknowledgeStatus();
		expect(requests[1]?.body).toContain("<Class>StatusAck</Class>");
	});
});
