import { type AccountsSubmission, buildAccountsSubmission } from "./accounts.js";
import type { PresenterCredentials } from "./credentials.js";
import {
	CompaniesHouseFilingApiError,
	CompaniesHouseFilingError,
	CompaniesHouseGatewayError,
	type GovTalkError,
} from "./errors.js";
import { createTransactionIdGenerator } from "./ids.js";
import {
	type GatewayResponse,
	parseGatewayResponse,
	parseSubmissionStatuses,
	type SubmissionStatus,
} from "./response.js";
import {
	buildGetSubmissionStatus,
	buildStatusAck,
	type StatusQuery,
} from "./status.js";

/**
 * The subset of the WHATWG `fetch` contract this client relies on. The global
 * `fetch` satisfies it.
 */
export type FetchLike = (
	input: string,
	init: {
		method: "POST";
		headers: Record<string, string>;
		body: string;
		signal?: AbortSignal;
	},
) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;

/**
 * The input gateway. Test and live submissions go to the same URL; the
 * `<GatewayTest>` flag and the test presenter credentials select the test
 * service (TIS v5.3 section 4 ("Submitting Tests"); "Important information for software
 * developers", Useful links).
 */
export const XML_GATEWAY_URL = "https://xmlgw.companieshouse.gov.uk/v1-0/xmlgw/Gateway";

export interface CompaniesHouseFilingClientOptions {
	credentials: PresenterCredentials;
	/** Send `<GatewayTest>1</GatewayTest>`. Required: there is no default. */
	test: boolean;
	/** The presenter's contact address, sent in every envelope. */
	emailAddress?: string | null | undefined;
	/** Gateway URL. Default `XML_GATEWAY_URL`. */
	url?: string;
	fetch?: FetchLike;
	/** Request timeout in milliseconds. Default `120000`; `0` disables it. */
	timeoutMs?: number;
	/** `<TransactionID>` source. Default: clock-based and increasing. */
	transactionId?: () => string;
}

/** What the gateway said when it took a submission in. */
export interface SubmissionReceipt {
	transactionId: string;
	submissionNumber: string;
	/** Legal receipt time (`<GatewayTimestamp>`), as the gateway wrote it. */
	receivedAt?: string | undefined;
	/** Recommended seconds before polling this submission, when given. */
	pollIntervalSeconds?: number | undefined;
	/** Warnings the gateway attached while accepting the message. */
	warnings: GovTalkError[];
	/** The request as sent, for the filing record. */
	request: string;
	/** The reply as received. */
	response: string;
}

export interface StatusPollResult {
	statuses: SubmissionStatus[];
	transactionId: string;
	response: string;
}

export interface WaitOptions {
	/** Delay between polls. Default: the gateway's PollInterval, else 60 s. */
	intervalMs?: number;
	/** Give up after this long. Default 1 hour. */
	timeoutMs?: number;
	signal?: AbortSignal;
}

/**
 * GovTalk error numbers with which the gateway answers a status poll that
 * has nothing to report (TIS v5.3 Appendix B). Both describe an empty result
 * of a request that was authenticated and read, not a refusal of it.
 *
 * - 8026 "No Documents in an accepted or rejected state": the presenter- or
 *   company-wide poll (options 2 and 3 of section 2.5) found no completed
 *   submission left to report, which is exactly what those options return.
 *   A poll by submission number also reports pending and parked
 *   submissions, so there 8026 would not mean "unknown" and stays an error.
 * - 8023 "No Documents Found": nothing matched at all, the error-code form
 *   of section 2.5's "No Transaction Found", whichever option was used.
 */
const NOTHING_TO_REPORT = { anyQuery: new Set([8023]), wide: new Set([8023, 8026]) };

const isNothingToReport = (errors: GovTalkError[], query: StatusQuery): boolean => {
	const codes =
		query.submissionNumber === undefined
			? NOTHING_TO_REPORT.wide
			: NOTHING_TO_REPORT.anyQuery;
	const blocking = errors.filter((error) => error.type !== "warning");
	return (
		blocking.length > 0 &&
		blocking.every((error) => error.number !== undefined && codes.has(error.number))
	);
};

const sleep = (ms: number, signal?: AbortSignal) =>
	new Promise<void>((resolve, reject) => {
		if (signal?.aborted) return reject(signal.reason);
		const timer = setTimeout(resolve, ms);
		signal?.addEventListener(
			"abort",
			() => {
				clearTimeout(timer);
				reject(signal.reason);
			},
			{ once: true },
		);
	});

/**
 * Client for the Companies House XML Gateway (input service): submit accounts,
 * poll submission status, acknowledge polled statuses.
 */
export class CompaniesHouseFilingClient {
	readonly #options: CompaniesHouseFilingClientOptions;
	readonly #fetch: FetchLike;
	readonly #nextTransactionId: () => string;

	constructor(options: CompaniesHouseFilingClientOptions) {
		this.#options = options;
		const resolved = options.fetch ?? (globalThis.fetch as FetchLike | undefined);
		if (resolved === undefined) {
			throw new CompaniesHouseFilingError(
				"No fetch implementation available; pass `fetch` in the client options",
			);
		}
		this.#fetch = resolved;
		this.#nextTransactionId =
			options.transactionId ?? createTransactionIdGenerator();
	}

	#envelope() {
		return {
			credentials: this.#options.credentials,
			test: this.#options.test,
			emailAddress: this.#options.emailAddress,
			transactionId: this.#nextTransactionId(),
		};
	}

	async #post(body: string, signal?: AbortSignal): Promise<GatewayResponse> {
		const timeoutMs = this.#options.timeoutMs ?? 120_000;
		const signals = [
			signal,
			timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : undefined,
		].filter((entry): entry is AbortSignal => entry !== undefined);
		let response: Awaited<ReturnType<FetchLike>>;
		let text: string;
		try {
			response = await this.#fetch(this.#options.url ?? XML_GATEWAY_URL, {
				method: "POST",
				headers: { "Content-Type": "text/xml; charset=UTF-8" },
				body,
				...(signals.length > 0 ? { signal: AbortSignal.any(signals) } : {}),
			});
			text = await response.text();
		} catch (error) {
			throw new CompaniesHouseFilingError(
				"Companies House gateway request failed",
				{
					cause: error,
				},
			);
		}
		if (!response.ok) {
			throw new CompaniesHouseFilingApiError(
				`Companies House gateway answered HTTP ${response.status}`,
				response.status,
				text,
			);
		}
		const parsed = parseGatewayResponse(text, response.status);
		const blocking = parsed.errors.filter((error) => error.type !== "warning");
		if (blocking.length > 0 || parsed.qualifier === "error") {
			throw new CompaniesHouseGatewayError(response.status, parsed.errors, text);
		}
		return parsed;
	}

	/**
	 * Submit accounts. Resolves once the gateway has parsed the envelope and
	 * the iXBRL and acknowledged receipt; the filing is then processed
	 * asynchronously, and its outcome is read with `getSubmissionStatus`.
	 * Throws `CompaniesHouseGatewayError` when the gateway refuses it (the
	 * accounts are then not delivered).
	 */
	async submitAccounts(
		input: Omit<
			AccountsSubmission,
			"credentials" | "test" | "emailAddress" | "transactionId"
		>,
		options: { signal?: AbortSignal } = {},
	): Promise<SubmissionReceipt> {
		const envelope = this.#envelope();
		const request = buildAccountsSubmission({ ...input, ...envelope });
		const parsed = await this.#post(request, options.signal);
		if (parsed.qualifier !== "acknowledgement" && parsed.qualifier !== "response") {
			throw new CompaniesHouseFilingApiError(
				`Unexpected reply qualifier ${parsed.qualifier ?? "(none)"} to a submission`,
				200,
				parsed.raw,
			);
		}
		const receipt: SubmissionReceipt = {
			transactionId: envelope.transactionId,
			submissionNumber: input.submissionNumber,
			receivedAt: parsed.gatewayTimestamp,
			pollIntervalSeconds: parsed.pollIntervalSeconds,
			warnings: parsed.errors,
			request,
			response: parsed.raw,
		};
		if (receipt.receivedAt === undefined) delete receipt.receivedAt;
		if (receipt.pollIntervalSeconds === undefined)
			delete receipt.pollIntervalSeconds;
		return receipt;
	}

	/**
	 * Ask for submission statuses (see `StatusQuery` for the three options).
	 * The gateway's "nothing to report" errors are an empty `statuses`, not a
	 * refusal (see `NOTHING_TO_REPORT`); `response` is then the error reply.
	 */
	async getSubmissionStatus(
		query: StatusQuery = {},
		options: { signal?: AbortSignal } = {},
	): Promise<StatusPollResult> {
		const envelope = this.#envelope();
		let parsed: GatewayResponse;
		try {
			parsed = await this.#post(
				buildGetSubmissionStatus(envelope, query),
				options.signal,
			);
		} catch (error) {
			if (
				error instanceof CompaniesHouseGatewayError &&
				isNothingToReport(error.errors, query) &&
				typeof error.details === "string"
			) {
				return {
					statuses: [],
					transactionId: envelope.transactionId,
					response: error.details,
				};
			}
			throw error;
		}
		return {
			statuses: parseSubmissionStatuses(parsed),
			transactionId: envelope.transactionId,
			response: parsed.raw,
		};
	}

	/**
	 * Acknowledge the statuses of the last presenter- or company-wide poll,
	 * which TIS v5.3 section 2.5.1 asks for immediately after each one.
	 */
	async acknowledgeStatus(options: { signal?: AbortSignal } = {}): Promise<void> {
		await this.#post(buildStatusAck(this.#envelope()), options.signal);
	}

	/**
	 * Poll one submission until it is no longer pending: accepted, rejected,
	 * parked (waiting on the presenter) or failed. Throws
	 * `CompaniesHouseFilingError` on timeout. Returns `undefined` when the
	 * gateway does not know the submission ("No Transaction Found").
	 */
	async waitForSubmission(
		submissionNumber: string,
		options: WaitOptions & { pollIntervalSeconds?: number | undefined } = {},
	): Promise<SubmissionStatus | undefined> {
		const intervalMs =
			options.intervalMs ??
			(options.pollIntervalSeconds !== undefined &&
			options.pollIntervalSeconds > 0
				? options.pollIntervalSeconds * 1000
				: 60_000);
		const deadline = Date.now() + (options.timeoutMs ?? 3_600_000);
		// Polling is sequential by nature: each poll waits on the previous answer.
		for (;;) {
			// oxlint-disable-next-line eslint/no-await-in-loop -- sequential polling
			const { statuses } = await this.getSubmissionStatus(
				{ submissionNumber },
				options.signal === undefined ? {} : { signal: options.signal },
			);
			const status = statuses.find(
				(entry) => entry.submissionNumber === submissionNumber,
			);
			if (status === undefined) return undefined;
			if (status.status !== "pending") return status;
			if (Date.now() + intervalMs > deadline) {
				throw new CompaniesHouseFilingError(
					`Submission ${submissionNumber} still pending when the wait timed out`,
				);
			}
			// oxlint-disable-next-line eslint/no-await-in-loop -- sequential polling
			await sleep(intervalMs, options.signal);
		}
	}
}
