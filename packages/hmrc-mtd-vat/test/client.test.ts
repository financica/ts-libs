import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	HmrcApiError,
	HmrcError,
	HmrcSandboxClient,
	HmrcValidationError,
	HmrcVatClient,
	type VatReturnSubmission,
} from "../src/index.js";
import { scripted } from "./helpers.js";

// Response examples from HMRC's VAT (MTD) 1.0 OpenAPI specification.
const examples = JSON.parse(
	readFileSync(
		join(import.meta.dirname, "fixtures", "vat-api-1.0-examples.json"),
		"utf8",
	),
) as Record<string, Record<string, unknown>>;
const example = (endpoint: string, name: string) => examples[endpoint]?.[name];

const fraud = { "Gov-Client-Connection-Method": "WEB_APP_VIA_SERVER" };
const client = (fetch: ReturnType<typeof scripted>["fetch"]) =>
	new HmrcVatClient({
		accessToken: () => "user-token",
		fraudPreventionHeaders: fraud,
		fetch,
	});

const submission: VatReturnSubmission = {
	periodKey: "18A2",
	vatDueSales: 10550,
	vatDueAcquisitions: -10045,
	totalVatDue: 505,
	vatReclaimedCurrPeriod: 10515,
	netVatDue: 10010,
	totalValueSalesExVAT: 30000,
	totalValuePurchasesExVAT: 30000,
	totalValueGoodsSuppliedExVAT: 300000,
	totalAcquisitionsExVAT: 300000,
	finalised: true,
};

describe("HmrcVatClient", () => {
	it("reads obligations and sends the fraud headers, token and version", async () => {
		const { fetch, requests } = scripted({
			body: example("obligations", "example-1"),
		});
		const obligations = await client(fetch).getObligations(
			"123456789",
			{ status: "O" },
			{ testScenario: "QUARTERLY_ONE_MET" },
		);
		expect(obligations).toEqual([
			{
				periodKey: "18A1",
				start: "2017-01-01",
				end: "2017-03-31",
				due: "2017-05-07",
				status: "F",
				received: "2017-05-06",
			},
			{
				periodKey: "18A2",
				start: "2017-04-01",
				end: "2017-06-30",
				due: "2017-08-07",
				status: "O",
				received: undefined,
			},
		]);
		expect(requests[0]).toMatchObject({
			method: "GET",
			url: "https://test-api.service.hmrc.gov.uk/organisations/vat/123456789/obligations?status=O",
			headers: {
				Accept: "application/vnd.hmrc.1.0+json",
				Authorization: "Bearer user-token",
				"Gov-Client-Connection-Method": "WEB_APP_VIA_SERVER",
				"Gov-Test-Scenario": "QUARTERLY_ONE_MET",
			},
		});
	});

	it("needs a date range unless asking for open obligations", async () => {
		const { fetch, requests } = scripted({ body: { obligations: [] } });
		await expect(
			client(fetch).getObligations("123456789", { status: "F" }),
		).rejects.toThrow(HmrcError);
		await client(fetch).getObligations("123456789", {
			from: "2026-01-01",
			to: "2026-12-31",
		});
		expect(requests.map((r) => r.url)).toEqual([
			"https://test-api.service.hmrc.gov.uk/organisations/vat/123456789/obligations?from=2026-01-01&to=2026-12-31",
		]);
	});

	it("submits a return and keeps the receipt", async () => {
		const { fetch, requests } = scripted({
			status: 201,
			body: {
				processingDate: "2018-01-16T08:20:27.895+0000",
				paymentIndicator: "BANK",
				formBundleNumber: "256660290587",
				chargeRefNumber: "aCxFaNx0FZsCvyWF",
			},
			headers: {
				"Receipt-ID": "2dd537bc-4244-4ebf-bac9-96321be13cdc",
				"Receipt-Timestamp": "2018-02-14T09:32:15Z",
				"X-CorrelationId": "c75f40a6-a3df-4429-a697-471eeec46435",
			},
		});
		const receipt = await client(fetch).submitReturn("123456789", submission);
		expect(receipt).toEqual({
			processingDate: "2018-01-16T08:20:27.895+0000",
			formBundleNumber: "256660290587",
			paymentIndicator: "BANK",
			chargeRefNumber: "aCxFaNx0FZsCvyWF",
			receiptId: "2dd537bc-4244-4ebf-bac9-96321be13cdc",
			receiptTimestamp: "2018-02-14T09:32:15Z",
			correlationId: "c75f40a6-a3df-4429-a697-471eeec46435",
		});
		expect(requests[0]?.headers["Content-Type"]).toBe("application/json");
		expect(JSON.parse(requests[0]?.body ?? "")).toMatchObject({
			periodKey: "18A2",
			netVatDue: 100.1,
			finalised: true,
		});
	});

	it("refuses a return that breaks HMRC's rules without calling HMRC", async () => {
		const { fetch, requests } = scripted({});
		await expect(
			client(fetch).submitReturn("123456789", { ...submission, totalVatDue: 0 }),
		).rejects.toThrow(HmrcValidationError);
		expect(requests).toEqual([]);
	});

	it("reads a stored return in pence, with a # period key encoded", async () => {
		const { fetch, requests } = scripted({
			body: example("viewReturn", "example-2"),
		});
		const stored = await client(fetch).getReturn("123456789", "#001");
		expect(requests[0]?.url).toBe(
			"https://test-api.service.hmrc.gov.uk/organisations/vat/123456789/returns/%23001",
		);
		expect(stored).toEqual({
			periodKey: "#001",
			vatDueSales: 10000,
			vatDueAcquisitions: 10000,
			totalVatDue: 20000,
			vatReclaimedCurrPeriod: 10000,
			netVatDue: 10000,
			totalValueSalesExVAT: 50000,
			totalValuePurchasesExVAT: 50000,
			totalValueGoodsSuppliedExVAT: 50000,
			totalAcquisitionsExVAT: 50000,
		});
	});

	it("reads liabilities, payments and information", async () => {
		const { fetch, requests } = scripted(
			{ body: example("liabilities", "example") },
			{ body: example("payments", "example") },
			{ body: example("information", "example-1") },
		);
		const range = { from: "2017-12-01", to: "2018-12-01" };
		expect(await client(fetch).getLiabilities("123456789", range)).toEqual([
			{
				taxPeriod: { from: "2018-04-06", to: "2018-07-06" },
				type: "VAT ...",
				originalAmount: 600030,
				outstandingAmount: 10051,
				due: "2018-07-06",
			},
		]);
		expect(await client(fetch).getPayments("123456789", range)).toEqual([
			{ amount: 10005, received: "2018-04-06" },
		]);
		const info = await client(fetch).getInformation("123456789");
		expect(info.customerDetails?.effectiveRegistrationDate).toBeDefined();
		expect(requests[0]?.url).toContain(
			"/liabilities?from=2017-12-01&to=2018-12-01",
		);
	});

	it("reads HMRC's 404 NOT_FOUND on a list query as an empty list", async () => {
		// What the sandbox answered for liabilities and payments over the last
		// year (2026-12-28 run): no stub data in that range.
		const notFound = {
			status: 404,
			body: {
				code: "NOT_FOUND",
				message: "The requested resource could not be found",
			},
		};
		const { fetch } = scripted(notFound, notFound, notFound);
		const range = { from: "2026-01-02", to: "2026-12-28" };
		expect(await client(fetch).getLiabilities("123456789", range)).toEqual([]);
		expect(await client(fetch).getPayments("123456789", range)).toEqual([]);
		expect(await client(fetch).getObligations("123456789")).toEqual([]);
	});

	it("still refuses a 404 that is not NOT_FOUND, and a missing return", async () => {
		const { fetch } = scripted(
			{
				status: 404,
				body: { code: "MATCHING_RESOURCE_NOT_FOUND", message: "x" },
			},
			{ status: 404, body: { code: "NOT_FOUND", message: "x" } },
		);
		const range = { from: "2026-01-02", to: "2026-12-28" };
		await expect(client(fetch).getLiabilities("123456789", range)).rejects.toThrow(
			HmrcApiError,
		);
		await expect(
			client(fetch).getReturn("123456789", "18A1"),
		).rejects.toMatchObject({
			status: 404,
			code: "NOT_FOUND",
		});
	});

	it("reads penalties and financial details, amounts in pence", async () => {
		const { fetch } = scripted(
			{ body: example("penalties", "example-2") },
			{ body: example("financialDetails", "example-1") },
		);
		const penalties = await client(fetch).getPenalties("123456789");
		expect(penalties.totalisations?.lateSubmissionPenaltyTotalValue).toBe(40000);
		expect(penalties.lateSubmissionPenalty?.details.length).toBeGreaterThan(0);
		expect(penalties.latePaymentPenalty?.details.length).toBeGreaterThan(0);
		const details = await client(fetch).getFinancialDetails(
			"123456789",
			"XM002610011594",
		);
		expect(details.totalisations?.totalOverdue).toBe(12345);
		expect(details.documentDetails.length).toBeGreaterThan(0);
	});

	it("turns HMRC's refusal into HmrcApiError with its code and fields", async () => {
		const { fetch } = scripted({
			status: 400,
			body: {
				code: "INVALID_REQUEST",
				message: "Invalid request",
				errors: [
					{
						code: "VAT_TOTAL_VALUE",
						message:
							"totalVatDue should be equal to vatDueSales + vatDueAcquisitions",
						path: "/totalVatDue",
					},
				],
			},
			headers: { "X-CorrelationId": "corr-1" },
		});
		const error = await client(fetch)
			.submitReturn("123456789", submission)
			.catch((e: unknown) => e);
		expect(error).toBeInstanceOf(HmrcApiError);
		expect(error).toMatchObject({
			status: 400,
			code: "INVALID_REQUEST",
			correlationId: "corr-1",
			errors: [{ code: "VAT_TOTAL_VALUE", path: "/totalVatDue" }],
		});
	});

	it("flags a 429 as rate limited", async () => {
		const { fetch } = scripted({
			status: 429,
			body: { code: "MESSAGE_THROTTLED_OUT" },
		});
		const error = await client(fetch)
			.getObligations("123456789")
			.catch((e: unknown) => e);
		expect(error).toBeInstanceOf(HmrcApiError);
		expect((error as HmrcApiError).rateLimited).toBe(true);
	});

	it("wraps network failures and refuses a bad VRN", async () => {
		const failing = new HmrcVatClient({
			accessToken: "t",
			fraudPreventionHeaders: fraud,
			fetch: async () => {
				throw new TypeError("fetch failed");
			},
		});
		const error = await failing
			.getObligations("123456789")
			.catch((e: unknown) => e);
		expect(error).toBeInstanceOf(HmrcError);
		expect((error as HmrcError).cause).toBeInstanceOf(TypeError);
		await expect(failing.getObligations("GB123456789")).rejects.toThrow(
			/nine-digit/,
		);
	});

	it("refuses a 2xx body that is not the documented shape", async () => {
		const { fetch } = scripted({ body: { obligations: [{ periodKey: "18A1" }] } });
		await expect(client(fetch).getObligations("123456789")).rejects.toThrow(
			HmrcApiError,
		);
	});
});

describe("HmrcSandboxClient", () => {
	it("creates an organisation enrolled for MTD VAT", async () => {
		const { fetch, requests } = scripted({
			status: 201,
			body: {
				userId: "945350439195",
				password: "bLohysg8utsa",
				userFullName: "Ida Newton",
				emailAddress: "ida.newton@example.com",
				organisationDetails: {
					name: "Company ABF123",
					address: {
						line1: "1 Abbey Road",
						line2: "Aberdeen",
						postcode: "TS1 1PA",
					},
				},
				vrn: "666119668",
			},
		});
		const sandbox = new HmrcSandboxClient({ accessToken: "app-token", fetch });
		const user = await sandbox.createTestOrganisation();
		expect(user).toMatchObject({
			userId: "945350439195",
			password: "bLohysg8utsa",
			organisationName: "Company ABF123",
			vrn: "666119668",
		});
		expect(requests[0]).toMatchObject({
			method: "POST",
			url: "https://test-api.service.hmrc.gov.uk/create-test-user/organisations",
			body: '{"serviceNames":["mtd-vat"]}',
		});
	});

	it("sends headers to the validator and reads its verdict", async () => {
		const { fetch, requests } = scripted({
			body: {
				specVersion: "3.3",
				code: "POTENTIALLY_INVALID_HEADERS",
				message: "At least 1 header is potentially invalid",
				warnings: [
					{
						code: "POTENTIALLY_INVALID_HEADER",
						message: "Value is a documentation address",
						headers: ["gov-client-public-ip"],
					},
				],
			},
		});
		const sandbox = new HmrcSandboxClient({ accessToken: "app-token", fetch });
		const result = await sandbox.validateFraudPreventionHeaders(fraud);
		expect(result).toEqual({
			specVersion: "3.3",
			code: "POTENTIALLY_INVALID_HEADERS",
			message: "At least 1 header is potentially invalid",
			errors: [],
			warnings: [
				{
					code: "POTENTIALLY_INVALID_HEADER",
					message: "Value is a documentation address",
					headers: ["gov-client-public-ip"],
				},
			],
		});
		expect(requests[0]?.url).toBe(
			"https://test-api.service.hmrc.gov.uk/test/fraud-prevention-headers/validate",
		);
		expect(requests[0]?.headers["Gov-Client-Connection-Method"]).toBe(
			"WEB_APP_VIA_SERVER",
		);
	});
});
