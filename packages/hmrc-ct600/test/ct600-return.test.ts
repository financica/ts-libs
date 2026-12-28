/**
 * The CT600 IRenvelope built from engine output: valid against the CT600 V3
 * (2026) schema v1.994 with xmllint, and, when `HMRC_LTS_URL` is set (see
 * scripts/lts-start.sh), accepted by HMRC's Local Test Service, which runs the
 * CT business rules, the IRmark check and HMRC's own CT calculator.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	buildCt600IRenvelope,
	buildSubmissionRequest,
	parseTransactionEngineMessage,
	renderComputationsIxbrl,
} from "../src/index.js";
import type { CtComputation, CtInput } from "../src/index.js";
import { computed, gbp, trading } from "./engine-helpers.js";

const schemas = join(import.meta.dirname, "..", "schemas");
const hasXmllint = (() => {
	try {
		execFileSync("xmllint", ["--version"], { stdio: "pipe" });
		return true;
	} catch {
		return false;
	}
})();

function xsdErrors(xml: string): string {
	const dir = mkdtempSync(join(tmpdir(), "ct600-xsd-"));
	const wrapper = join(dir, "wrapper.xsd");
	writeFileSync(
		wrapper,
		`<xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema" targetNamespace="urn:wrapper">` +
			`<xsd:import namespace="http://www.govtalk.gov.uk/CM/envelope" schemaLocation="${join(schemas, "envelope-v2-0-HMRC.xsd")}"/>` +
			`<xsd:import namespace="http://www.govtalk.gov.uk/taxation/CT/5" schemaLocation="${join(schemas, "CT-2014-v1-994.xsd")}"/>` +
			`</xsd:schema>`,
	);
	const file = join(dir, "message.xml");
	writeFileSync(file, xml);
	try {
		execFileSync("xmllint", ["--nonet", "--noout", "--schema", wrapper, file], {
			env: { ...process.env, XML_CATALOG_FILES: join(schemas, "catalog.xml") },
			stdio: "pipe",
		});
		return "";
	} catch (error) {
		return String((error as { stderr?: Buffer }).stderr ?? error);
	}
}

const placeholder = (title: string) =>
	`<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title></head><body/></html>`;

const company = {
	name: "Example Trading Limited",
	utr: "8596148860",
	companyNumber: "01234567",
	tradeName: "Example Trading",
};

const message = (input: CtInput, c: CtComputation) =>
	buildSubmissionRequest({
		body: buildCt600IRenvelope({
			computation: c,
			company: {
				name: "Example Trading Limited",
				registrationNumber: "01234567",
				utr: "8596148860",
			},
			declaration: { name: "A Director", status: "Director" },
			accounts: { document: placeholder("accounts"), filename: "accounts.html" },
			computations: {
				document: renderComputationsIxbrl(input, c, company),
				filename: "computations.html",
			},
			exports: { goods: false, services: false },
		}),
		gatewayTest: true,
		credentials: { senderId: "CTUser100", password: "password" },
		keys: [{ type: "UTR", value: "8596148860" }],
		channel: { vendorId: "0000", product: "Financica", version: "0.1.0" },
		timestamp: "2027-12-01T10:00:00",
	});

const scenarios: Record<string, CtInput> = {
	"small profits": trading("2024-04-01", "2025-03-31", 40_000, {
		turnover: gbp(250_000),
	}),
	"marginal relief across two financial years with exempt distributions (CTM03925)":
		trading("2025-10-01", "2026-09-30", 90_000, {
			exemptDistributions: gbp(8_000),
		}),
	"straddling 1 April 2023 (CTM03955)": trading("2023-01-01", "2023-12-31", 175_000, {
		associatedCompanies: 2,
	}),
	"capital allowances, losses, donations and a loan to a participator": trading(
		"2025-04-01",
		"2026-03-31",
		180_000,
		{
			addBacks: [
				{ kind: "depreciation", amount: gbp(12_000) },
				{ kind: "client-entertaining", amount: gbp(1_500) },
			],
			deductions: [{ kind: "interest-receivable", amount: gbp(2_000) }],
			nonTradingIncome: { interest: gbp(2_000) },
			qualifyingCharitableDonations: gbp(1_000),
			capitalAllowances: {
				mainPoolBroughtForward: gbp(20_000),
				specialRatePoolBroughtForward: gbp(8_000),
				additions: [
					{
						id: "van",
						kind: "plant-and-machinery",
						date: "2025-05-01",
						cost: gbp(15_000),
						newAndUnused: false,
					},
					{
						id: "press",
						kind: "plant-and-machinery",
						date: "2025-06-01",
						cost: gbp(40_000),
						newAndUnused: true,
					},
					{
						id: "car",
						kind: "car",
						date: "2025-07-01",
						cost: gbp(25_000),
						newAndUnused: true,
						co2GramsPerKm: 120,
					},
				],
			},
			losses: { broughtForwardPost2017: gbp(30_000) },
			loansToParticipators: {
				loans: [
					{
						participator: "A Director",
						date: "2025-09-01",
						amount: gbp(12_000),
						repayments: [
							{ date: "2026-06-30", amount: gbp(4_000), kind: "repaid" },
						],
					},
				],
				returnDate: "2026-12-01",
			},
		},
	),
	"trading loss": trading("2024-04-01", "2025-03-31", -20_000, {
		nonTradingIncome: { interest: gbp(500) },
		losses: { currentYearClaim: true },
	}),
};

describe("CT600 IRenvelope", () => {
	for (const [name, input] of Object.entries(scenarios)) {
		it.skipIf(!hasXmllint)(`${name}: valid against CT-2014-v1-994.xsd`, () => {
			expect(xsdErrors(message(input, computed(input)))).toBe("");
		});
	}

	it("carries the boxes of the computation", () => {
		const c = computed(
			scenarios[
				"marginal relief across two financial years with exempt distributions (CTM03925)"
			] as CtInput,
		);
		const xml = buildCt600IRenvelope({
			computation: c,
			company: { name: "X Ltd", utr: "8596148860" },
			declaration: { name: "A Director", status: "Director" },
			accounts: { noAccountsReason: "Not within charge to CT" },
			computations: { noComputationsReason: "Not within charge to CT" },
		});
		expect(xml).toContain(
			"<MarginalReliefForRingFenceTrades>2093.88</MarginalReliefForRingFenceTrades>",
		);
		expect(xml).toContain("<FinancialYearTwo><Year>2026</Year>");
		expect(xml).toContain('<IRmark Type="generic"></IRmark>');
	});
});

const ltsUrl = process.env["HMRC_LTS_URL"];
describe.skipIf(!ltsUrl)("HMRC Local Test Service", () => {
	for (const [name, input] of Object.entries(scenarios)) {
		it(`${name}: accepted, IRmark confirmed`, async () => {
			const xml = message(input, computed(input));
			const response = await fetch(ltsUrl ?? "", {
				method: "POST",
				headers: { "content-type": "application/x-binary" },
				body: xml,
			});
			const text = await response.text();
			const parsed = parseTransactionEngineMessage(text);
			if (parsed.kind !== "response") throw new Error(text);
			expect(parsed.kind).toBe("response");
		});
	}
});
