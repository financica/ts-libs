/**
 * Property-style stress run against HMRC's Local Test Service: generate a
 * seeded set of varied inputs inside the engine's scope
 * (scripts/stress-generator.ts), build each CT600 with an accounts iXBRL
 * (@financica/uk-accounts, FRS 105 micro with the P&L) and the computations
 * iXBRL attached, submit it to the LTS, and classify every response:
 *
 * - accepted: a SuccessResponse with the IRmark receipt;
 * - rule: rejected by a CT business rule of the Schematron
 *   (CT-2014-v1-994.sch, the number is the rule's errorCode diagnostic);
 * - calc: rejected by HMRC's CT calculator (Calc.jar, an error number that is
 *   no Schematron rule, such as 9043 for marginal relief). For these the
 *   calculator's own figures are dumped with its TraceDumper.
 *
 *   scripts/lts-start.sh
 *   HMRC_LTS_URL=http://localhost:5665/LTS/LTSPostServlet \
 *     bun scripts/lts-stress.ts --seed 1 --count 500 [--out dir] [--concurrency 4]
 *     [--only s1-0042] [--trace-all]
 *
 * Not part of the test run: it needs the LTS (and java for the traces). Exit
 * status 0 when every case is accepted, 1 otherwise. The summary is printed
 * and written to `<out>/summary.json`; every case not accepted leaves its
 * message, response and calculator trace in `<out>/failures/`; every
 * computations document is kept in `<out>/computations/` for Arelle
 * (scripts/ct-comp-sample.sh).
 */
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { renderAccountsIxbrl, validateAccounts } from "../../uk-accounts/src/index.js";
import type { UkAccountsInput, UkFact } from "../../uk-accounts/src/index.js";
import {
	buildCt600IRenvelope,
	buildSubmissionRequest,
	parseTransactionEngineMessage,
	renderComputationsIxbrl,
} from "../src/index.js";
import type { CtComputation, CtInput } from "../src/index.js";
import { generateCases } from "./stress-generator.js";
import type { StressCase } from "./stress-generator.js";

const run = promisify(execFile);
const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
	const i = args.indexOf(`--${name}`);
	return i >= 0 ? args[i + 1] : undefined;
};
const seed = Number(flag("seed") ?? 1);
const count = Number(flag("count") ?? 500);
const concurrency = Number(flag("concurrency") ?? 4);
const only = flag("only");
/** Run the calculator's TraceDumper on every case, to report which figures it recomputed. */
const traceAll = args.includes("--trace-all");
const out = flag("out") ?? join(process.cwd(), `lts-stress-${seed}`);
const ltsUrl =
	process.env["HMRC_LTS_URL"] ?? "http://localhost:5665/LTS/LTSPostServlet";
const ltsRoot =
	process.env["LTS_ROOT"] ?? join(homedir(), ".cache/uk-filing/taxonomies/lts");
const artefacts = join(
	ltsRoot,
	"LTS8.4/HMRCTools/RIMArtefacts/CT/CT600/2015-2016 v3/1.994",
);

/** errorCode diagnostics of the CT Schematron: these numbers are business rules, any other is the calculator. */
function schematronRules(): Map<number, string> {
	const sch = readFileSync(join(artefacts, "CT-2014-v1-994.sch"), "utf8");
	const rules = new Map<number, string>();
	for (const m of sch.matchAll(/<sch:diagnostic id="errorCode\.([^"]+)">(\d+)</g))
		rules.set(Number(m[2]), m[1] as string);
	return rules;
}

const COMPANY = {
	name: "Stress Test Trading Limited",
	utr: "8596148860",
	companyNumber: "01234567",
	tradeName: "Stress testing",
};

/** A minimal FRS 105 micro-entity accounts document whose profit before tax is the engine's input. */
function accounts(input: CtInput, c: CtComputation): string {
	const pbt = input.accountingProfitBeforeTax;
	const turnover = Math.max(input.turnover ?? 0, pbt, 0);
	const tax = c.netCorporationTax;
	const profit = pbt - tax;
	const fixed = 1_000_00;
	const current = Math.max(profit, 0) + 5_000_00;
	const creditors = 2_000_00 + Math.max(-profit, 0);
	const facts: UkFact[] = [];
	const f = (concept: string, value: number, dimensions?: Record<string, string>) =>
		facts.push({
			concept,
			period: "current",
			value,
			...(dimensions ? { dimensions } : {}),
		});
	f("TurnoverRevenue", turnover);
	f("OtherOperatingExpensesFormat2", turnover - pbt);
	f("TaxTaxCreditOnProfitOrLossOnOrdinaryActivities", tax);
	f("ProfitLoss", profit);
	const netCurrent = current - creditors;
	f("FixedAssets", fixed);
	f("CurrentAssets", current);
	f("Creditors", creditors, {
		MaturitiesOrExpirationPeriodsDimension: "WithinOneYear",
	});
	f("NetCurrentAssetsLiabilities", netCurrent);
	f("TotalAssetsLessCurrentLiabilities", fixed + netCurrent);
	f("NetAssetsLiabilities", fixed + netCurrent);
	f("Equity", fixed + netCurrent);
	const doc: UkAccountsInput = {
		framework: "FRS105",
		taxonomyYear: input.period.end >= "2026-01-01" ? 2026 : 2025,
		entity: {
			name: COMPANY.name,
			companyNumber: COMPANY.companyNumber,
			registeredOffice: {
				line1: "1 Test Street",
				town: "London",
				postcode: "N1 1AA",
			},
			countryOfIncorporation: "EnglandWales",
			principalActivity: "Stress testing",
			directors: ["Ann Director"],
			signingDirector: "Ann Director",
			approvalDate: c.payment.normalDueDate,
		},
		periods: { current: input.period },
		statements: {
			auditExemption: "s477",
			membersHaveNotRequiredAudit: true,
			directorsAcknowledgeResponsibilities: true,
			preparedUnderSmallCompaniesRegime: true,
			profitAndLossFiled: true,
		},
		notes: { averageNumberOfEmployees: { current: 1 } },
		software: { name: "Financica", version: "stress" },
		facts,
	};
	const findings = validateAccounts(doc).filter((x) => x.severity === "error");
	if (findings.length > 0)
		throw new Error(
			`accounts: ${findings.map((x) => `${x.code} ${x.concept ?? ""} ${x.message}`).join("; ")}`,
		);
	return renderAccountsIxbrl(doc);
}

function message(k: StressCase, computations: string): string {
	return buildSubmissionRequest({
		body: buildCt600IRenvelope({
			computation: k.computation,
			company: {
				name: COMPANY.name,
				registrationNumber: COMPANY.companyNumber,
				utr: COMPANY.utr,
			},
			declaration: { name: "Ann Director", status: "Director" },
			accounts: {
				document: accounts(k.input, k.computation),
				filename: "accounts.html",
			},
			computations: { document: computations, filename: "computations.html" },
			exports: { goods: false, services: false },
		}),
		gatewayTest: true,
		credentials: { senderId: "CTUser100", password: "password" },
		keys: [{ type: "UTR", value: COMPANY.utr }],
		channel: { vendorId: "0000", product: "Financica", version: "stress" },
		timestamp: "2028-12-01T10:00:00",
	});
}

type Outcome =
	| { kind: "accepted" }
	| {
			kind: "rejected";
			rules: {
				number: number;
				rule?: string;
				calc: boolean;
				text: string;
				location: string;
			}[];
	  }
	| { kind: "crash"; error: string };

async function submit(xml: string, rules: Map<number, string>): Promise<Outcome> {
	const response = await fetch(ltsUrl, {
		method: "POST",
		headers: { "content-type": "application/x-binary" },
		body: xml,
	});
	const text = await response.text();
	const parsed = parseTransactionEngineMessage(text);
	if (parsed.kind === "response") return { kind: "accepted" };
	if (parsed.kind !== "error")
		return { kind: "crash", error: `unexpected ${parsed.kind}` };
	const entries =
		parsed.businessErrors.length > 0 ? parsed.businessErrors : parsed.errors;
	return {
		kind: "rejected",
		rules: entries.map((e) => {
			const number = e.number ?? 0;
			const rule = rules.get(number);
			return {
				number,
				...(rule ? { rule } : {}),
				calc: rule === undefined,
				text: e.text.join(" "),
				location: e.location
					.join(" ")
					.replace(
						/\/hd:GovTalkMessage\[1\]\/hd:Body\[1\]\/ct:IRenvelope\[1\]\/ct:CompanyTaxReturn\[1\]/,
						"",
					),
			};
		}),
	};
}

async function trace(file: string): Promise<string> {
	const lib = join(ltsRoot, "LTS8.4/HMRCTools/LTS/lib");
	const { stdout, stderr } = await run(
		"java",
		[
			"-cp",
			`${join(artefacts, "Calc.jar")}:${lib}/*`,
			"com.decisionsoft.rim.calc.TraceDumper",
			file,
			`${file}.trace`,
		],
		{ maxBuffer: 64 * 1024 * 1024 },
	).catch((e: { stdout?: string; stderr?: string }) => ({
		stdout: e.stdout ?? "",
		stderr: e.stderr ?? String(e),
	}));
	return stdout + stderr;
}

async function main(): Promise<void> {
	const rules = schematronRules();
	const generated = generateCases(seed, count);
	const cases = only ? generated.cases.filter((c) => c.id === only) : generated.cases;
	mkdirSync(join(out, "failures"), { recursive: true });
	mkdirSync(join(out, "computations"), { recursive: true });
	if (traceAll) mkdirSync(join(out, "traces"), { recursive: true });
	const calculatorItems = new Map<string, number>();
	const results: { id: string; tags: string[]; outcome: Outcome }[] = [];
	let next = 0;
	const worker = async (): Promise<void> => {
		while (next < cases.length) {
			const k = cases[next++] as StressCase;
			let outcome: Outcome;
			let xml = "";
			try {
				const computations = renderComputationsIxbrl(
					k.input,
					k.computation,
					COMPANY,
				);
				writeFileSync(join(out, "computations", `${k.id}.html`), computations);
				xml = message(k, computations);
				outcome = await submit(xml, rules);
			} catch (error) {
				outcome = {
					kind: "crash",
					error: String(error instanceof Error ? error.stack : error),
				};
			}
			if (outcome.kind !== "accepted") {
				const base = join(out, "failures", k.id);
				writeFileSync(
					`${base}.input.json`,
					JSON.stringify(
						{ tags: k.tags, input: k.input, boxes: k.computation.boxes },
						null,
						2,
					),
				);
				writeFileSync(`${base}.outcome.json`, JSON.stringify(outcome, null, 2));
				if (xml) {
					writeFileSync(`${base}.xml`, xml);
					if (
						outcome.kind === "rejected" &&
						outcome.rules.some((x) => x.calc)
					)
						await trace(`${base}.xml`);
				}
			}
			if (traceAll && xml) {
				const file = join(out, "traces", `${k.id}.xml`);
				writeFileSync(file, xml);
				await trace(file);
				const dump = readFileSync(`${file}.trace`, "utf8");
				// Top-level lines of the trace are the figures the calculator checks.
				for (const line of dump.split("\n")) {
					const m = /^ {9}(\S+)/.exec(line);
					if (m)
						calculatorItems.set(
							m[1] as string,
							(calculatorItems.get(m[1] as string) ?? 0) + 1,
						);
				}
			}
			results.push({ id: k.id, tags: k.tags, outcome });
		}
	};
	await Promise.all(Array.from({ length: concurrency }, worker));

	const byRule = new Map<
		string,
		{ count: number; calc: boolean; text: string; cases: string[] }
	>();
	for (const r of results) {
		if (r.outcome.kind === "rejected") {
			for (const e of r.outcome.rules) {
				const key = `${e.number}${e.rule ? ` (${e.rule})` : ""} at ${e.location}`;
				const entry = byRule.get(key) ?? {
					count: 0,
					calc: e.calc,
					text: e.text,
					cases: [],
				};
				entry.count += 1;
				if (entry.cases.length < 5) entry.cases.push(r.id);
				byRule.set(key, entry);
			}
		} else if (r.outcome.kind === "crash") {
			const key = `crash: ${r.outcome.error.split("\n")[0]}`;
			const entry = byRule.get(key) ?? {
				count: 0,
				calc: false,
				text: "",
				cases: [],
			};
			entry.count += 1;
			if (entry.cases.length < 5) entry.cases.push(r.id);
			byRule.set(key, entry);
		}
	}
	const outcomes = results.map((r) => {
		if (r.outcome.kind !== "rejected") return r.outcome.kind;
		return r.outcome.rules.some((x) => x.calc) ? "calc" : "rule";
	});
	const tagCounts: Record<string, number> = {};
	for (const r of results)
		for (const t of new Set(r.tags)) tagCounts[t] = (tagCounts[t] ?? 0) + 1;
	const summary = {
		seed,
		cases: results.length,
		accepted: outcomes.filter((o) => o === "accepted").length,
		rejectedByRule: outcomes.filter((o) => o === "rule").length,
		calculationMismatch: outcomes.filter((o) => o === "calc").length,
		crashed: outcomes.filter((o) => o === "crash").length,
		skippedOutOfScope: generated.skipped,
		calculatorChecked: Object.fromEntries([...calculatorItems].sort()),
		errors: Object.fromEntries([...byRule].sort((a, b) => b[1].count - a[1].count)),
		tags: Object.fromEntries(Object.entries(tagCounts).sort()),
	};
	writeFileSync(join(out, "summary.json"), JSON.stringify(summary, null, 2));
	console.log(JSON.stringify({ ...summary, tags: undefined }, null, 2));
	process.exit(summary.accepted === summary.cases ? 0 : 1);
}

await main();
