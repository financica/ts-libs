import {
	buildDataRequest,
	buildDeleteRequest,
	buildPollRequest,
	type DataRequestInput,
} from "./envelope.js";
import {
	GovTalkParseError,
	TransactionEngineApiError,
	TransactionEngineError,
} from "./errors.js";
import {
	parseTransactionEngineMessage,
	type AcknowledgementMessage,
	type TransactionEngineMessage,
} from "./messages.js";

/**
 * HMRC Transaction Engine endpoints. Submissions (and delete and list
 * requests) go to `submission`; polls go to the ResponseEndPoint of the
 * acknowledgement, or to `poll` when it names none.
 *
 * - live submission: "Transaction Engine: Document Submission Protocol" v2.0,
 *   section 2.4.2.
 * - External Test Service: DSP v2.0 Appendix D (submission) and "Corporation
 *   Tax Online: How to use the test service" v1.4a (submission and poll).
 * - live poll: by analogy with the test service; no document names it, and
 *   the acknowledgement's ResponseEndPoint takes precedence when present.
 */
export const TRANSACTION_ENGINE_ENDPOINTS = {
	test: {
		submission: "https://test-transaction-engine.tax.service.gov.uk/submission",
		poll: "https://test-transaction-engine.tax.service.gov.uk/poll",
	},
	live: {
		submission: "https://transaction-engine.tax.service.gov.uk/submission",
		poll: "https://transaction-engine.tax.service.gov.uk/poll",
	},
} as const;

export interface TransactionEngineEndpoint {
	submission: string;
	poll?: string | null | undefined;
}

export interface TransactionEngineClientOptions {
	/**
	 * `test` (External Test Service), `live`, or explicit URLs: for HMRC's
	 * Local Test Service, `{ submission: "http://localhost:5665/LTS/LTSPostServlet" }`.
	 */
	endpoint: "test" | "live" | TransactionEngineEndpoint;
	fetch?: typeof fetch;
	/** Waits between polls; defaults to a timer. Injected in tests. */
	sleep?: (milliseconds: number) => Promise<void>;
	/** Polls before `submitAndPoll` gives up. Default 20. */
	maxPolls?: number;
	/** Used when an acknowledgement carries no PollInterval. Default 10 seconds (the DSP samples' value). */
	defaultPollIntervalSeconds?: number;
}

export interface PollInput {
	correlationId: string;
	messageClass?: string | null | undefined;
	testInLive?: boolean | null | undefined;
	/** The acknowledgement's ResponseEndPoint; defaults to the configured poll URL. */
	endpoint?: string | null | undefined;
}

export interface DeleteInput {
	correlationId: string;
	messageClass?: string | null | undefined;
	testInLive?: boolean | null | undefined;
	endpoint?: string | null | undefined;
}

/**
 * Client for the Transaction Engine's Document Submission Protocol (DSP
 * v2.0): submit a GovTalk message, poll for HMRC's answer, delete it once
 * read, list what the engine holds.
 *
 * Every method returns the parsed GovTalk message: an acknowledgement, a
 * response, an error (SUBMISSION_ERROR or business error, both outcomes, not
 * exceptions), a delete response or a data response. Transport failures throw
 * `TransactionEngineError`; an HTTP status other than 2xx, or a reply that is
 * not a GovTalk message, throws `TransactionEngineApiError`.
 */
export class TransactionEngineClient {
	readonly endpoint: TransactionEngineEndpoint;
	/** GatewayTest for delete and list requests: 1 for the test service, 0 live, omitted for a custom endpoint. */
	readonly gatewayTest: boolean | undefined;
	readonly #fetch: typeof fetch;
	readonly #sleep: (milliseconds: number) => Promise<void>;
	readonly #maxPolls: number;
	readonly #defaultPollInterval: number;

	constructor(options: TransactionEngineClientOptions) {
		if (options.endpoint === "test" || options.endpoint === "live") {
			this.endpoint = TRANSACTION_ENGINE_ENDPOINTS[options.endpoint];
			this.gatewayTest = options.endpoint === "test";
		} else {
			this.endpoint = options.endpoint;
			this.gatewayTest = undefined;
		}
		this.#fetch = options.fetch ?? globalThis.fetch;
		this.#sleep =
			options.sleep ??
			((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
		this.#maxPolls = options.maxPolls ?? 20;
		this.#defaultPollInterval = options.defaultPollIntervalSeconds ?? 10;
	}

	/** POSTs a GovTalk message and parses the reply. */
	async send(message: string, url: string): Promise<TransactionEngineMessage> {
		let response: Response;
		try {
			response = await this.#fetch(url, {
				method: "POST",
				// DSP v2.0 Appendix E: content type application/xml.
				headers: { "Content-Type": "application/xml; charset=utf-8" },
				body: message,
			});
		} catch (cause) {
			throw new TransactionEngineError(
				`Could not reach the Transaction Engine at ${url}`,
				{ cause },
			);
		}
		let text: string;
		try {
			text = await response.text();
		} catch (cause) {
			throw new TransactionEngineError(
				"Could not read the Transaction Engine's reply",
				{ cause },
			);
		}
		if (!response.ok) {
			throw new TransactionEngineApiError(
				`Transaction Engine answered HTTP ${response.status}`,
				response.status,
				text,
			);
		}
		try {
			return parseTransactionEngineMessage(text);
		} catch (cause) {
			if (cause instanceof GovTalkParseError) {
				throw new TransactionEngineApiError(
					"The Transaction Engine's reply is not a GovTalk message",
					response.status,
					text,
					{
						cause,
					},
				);
			}
			throw cause;
		}
	}

	/** SUBMISSION_REQUEST: send a message built by `buildSubmissionRequest`. */
	submit(message: string): Promise<TransactionEngineMessage> {
		return this.send(message, this.endpoint.submission);
	}

	/** SUBMISSION_POLL for one CorrelationID. */
	poll(input: PollInput): Promise<TransactionEngineMessage> {
		const url = input.endpoint || this.endpoint.poll || this.endpoint.submission;
		return this.send(
			buildPollRequest({
				correlationId: input.correlationId,
				messageClass: input.messageClass,
				testInLive: input.testInLive,
			}),
			url,
		);
	}

	/**
	 * Submits, then polls while the engine acknowledges, waiting PollInterval
	 * seconds each time and polling the ResponseEndPoint it names (DSP v2.0
	 * section 2.3.2). Returns the first message that is not an
	 * acknowledgement: the response or error. The caller deletes it with
	 * `delete` once stored (step 7). Throws `TransactionEngineError` when the
	 * engine still acknowledges after `maxPolls` polls; the last
	 * acknowledgement is its `cause`, so polling can resume later.
	 */
	async submitAndPoll(message: string): Promise<TransactionEngineMessage> {
		let reply = await this.submit(message);
		let polls = 0;
		while (reply.kind === "acknowledgement") {
			if (polls >= this.#maxPolls) {
				throw new TransactionEngineError(
					`Still acknowledged after ${polls} polls`,
					{ cause: reply },
				);
			}
			const ack: AcknowledgementMessage = reply;
			// oxlint-disable-next-line no-await-in-loop -- DSP polls are sequential: each waits for the previous reply
			await this.#sleep((ack.pollInterval ?? this.#defaultPollInterval) * 1000);
			// oxlint-disable-next-line no-await-in-loop -- DSP polls are sequential: each waits for the previous reply
			reply = await this.poll({
				correlationId: ack.correlationId,
				messageClass: ack.messageClass,
				endpoint: ack.responseEndPoint,
			});
			polls++;
		}
		return reply;
	}

	/** DELETE_REQUEST for a response already read (DSP v2.0 section 3.7). */
	delete(input: DeleteInput): Promise<TransactionEngineMessage> {
		return this.send(
			buildDeleteRequest({
				correlationId: input.correlationId,
				messageClass: input.messageClass,
				testInLive: input.testInLive,
				gatewayTest: this.gatewayTest,
			}),
			input.endpoint || this.endpoint.submission,
		);
	}

	/** DATA_REQUEST: the submissions the engine holds for these credentials (DSP v2.0 section 3.9). */
	list(
		input: Omit<DataRequestInput, "gatewayTest">,
	): Promise<TransactionEngineMessage> {
		return this.send(
			buildDataRequest({ ...input, gatewayTest: this.gatewayTest }),
			this.endpoint.submission,
		);
	}
}
