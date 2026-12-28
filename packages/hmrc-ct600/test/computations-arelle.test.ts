import { execFile } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { renderComputationsIxbrl } from "../src/computations/index.js";
import type { CtInput } from "../src/engine/types.js";
import { computed, gbp } from "./engine-helpers.js";

/**
 * Validates rendered computations with Arelle (XBRL 2.1, Inline XBRL 1.1,
 * XBRL Dimensions) through scripts/arelle-ct-comp.sh.
 *
 * Needs `HMRC_CT_ARELLE` (the `arelleCmdLine` executable) and
 * `HMRC_CT_COMP_TAXONOMY`: either HMRC's `CT2025-v1.0.0.zip`, which HMRC's
 * Software Developers Support Team distributes, or the word `standin` to
 * validate against the stand-in the script builds from the ct-comp 2023
 * concept schemas (no linkbases, so no dimensional check). Without them the
 * suite is skipped, unless `HMRC_CT_ARELLE_REQUIRED` is set.
 */
const arelle = process.env["HMRC_CT_ARELLE"];
const taxonomy = process.env["HMRC_CT_COMP_TAXONOMY"];
const required = Boolean(process.env["HMRC_CT_ARELLE_REQUIRED"]);
const configured = Boolean(arelle && taxonomy);
const run = promisify(execFile);
const script = join(import.meta.dirname, "../scripts/arelle-ct-comp.sh");

const COMPANY = {
	name: "Example Trading Ltd",
	utr: "1234567890",
	companyNumber: "01234567",
	tradeName: "Software consultancy",
};

const CASES: Record<string, CtInput> = {
	"profit with allowances, losses and a participator loan": {
		period: { start: "2025-04-01", end: "2026-03-31" },
		accountingProfitBeforeTax: gbp(120_000),
		addBacks: [
			{ kind: "depreciation", amount: gbp(8_000) },
			{ kind: "client-entertaining", amount: gbp(1_250.5) },
			{ kind: "charitable-donations", amount: gbp(1_000) },
		],
		deductions: [{ kind: "interest-receivable", amount: gbp(1_200) }],
		nonTradingIncome: { interest: gbp(1_200) },
		capitalAllowances: {
			mainPoolBroughtForward: gbp(20_000),
			specialRatePoolBroughtForward: gbp(5_000),
			additions: [
				{
					id: "van",
					kind: "plant-and-machinery",
					date: "2025-06-01",
					cost: gbp(1_030_000),
					newAndUnused: true,
				},
				{
					id: "lift",
					kind: "integral-feature",
					date: "2025-07-01",
					cost: gbp(12_000),
					newAndUnused: true,
				},
				{
					id: "ev",
					kind: "car",
					date: "2025-08-01",
					cost: gbp(40_000),
					newAndUnused: true,
					co2GramsPerKm: 0,
				},
			],
		},
		losses: { broughtForwardPost2017: gbp(10_000) },
		qualifyingCharitableDonations: gbp(1_000),
		associatedCompanies: 1,
		loansToParticipators: {
			loans: [
				{ participator: "Jane Smith", date: "2025-05-01", amount: gbp(12_000) },
			],
		},
	},
	"short-life assets: AIA, a nil pool and a balancing allowance": {
		period: { start: "2025-04-01", end: "2026-03-31" },
		accountingProfitBeforeTax: gbp(60_000),
		capitalAllowances: {
			singleAssetPools: [
				{
					id: "laptops",
					kind: "short-life-asset",
					writtenDownValue: gbp(1_500),
					cutOff: "2032-03-31",
				},
			],
			additions: [
				{
					id: "glasses",
					kind: "plant-and-machinery",
					date: "2025-09-01",
					cost: gbp(1_200),
					newAndUnused: false,
					shortLifeAsset: true,
				},
			],
			disposals: [
				{
					id: "laptops-sold",
					date: "2026-01-15",
					proceeds: gbp(200),
					originalCost: gbp(3_000),
					pool: "single-asset",
					singleAssetPoolId: "laptops",
				},
			],
		},
		associatedCompanies: 0,
	},
	"loss straddling two financial years": {
		period: { start: "2025-01-01", end: "2025-12-31" },
		accountingProfitBeforeTax: gbp(-15_000),
		addBacks: [{ kind: "depreciation", amount: gbp(2_000) }],
		nonTradingIncome: { interest: gbp(3_000) },
		losses: { currentYearClaim: true, broughtForwardPre2017: gbp(4_000) },
		associatedCompanies: 0,
	},
};

describe.skipIf(!configured && !required)("Arelle validation of computations", () => {
	const workdir = mkdtempSync(join(tmpdir(), "ct-comp-arelle-"));
	for (const [name, input] of Object.entries(CASES)) {
		it(`${name}: no errors`, async () => {
			const file = join(workdir, `${name.replaceAll(" ", "-")}.html`);
			writeFileSync(
				file,
				renderComputationsIxbrl(input, computed(input), COMPANY),
			);
			const env: Record<string, string | undefined> = {
				...process.env,
				HMRC_CT_ARELLE: arelle ?? "",
			};
			const args = taxonomy === "standin" ? [file, "--standin"] : [file];
			if (taxonomy !== "standin") env["HMRC_CT_COMP_TAXONOMY"] = taxonomy ?? "";
			const { stdout } = await run(script, args, {
				env,
				maxBuffer: 16 * 1024 * 1024,
			}).catch((error: { stdout?: string }) => ({
				stdout: error.stdout ?? String(error),
			}));
			expect(stdout).toMatch(/^errors: 0, warnings: \d+$/m);
		}, 120_000);
	}
});
