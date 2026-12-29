import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
	checkIxbrlDocument,
	readIxbrlFacts,
	renderAccountsIxbrl,
	validateAccounts,
} from "../src/index.js";
import type { UkFact } from "../src/index.js";
import { SAMPLES } from "./samples.js";

const sortFacts = (facts: UkFact[]) =>
	facts
		.map((fact) => ({ ...fact, dimensions: fact.dimensions ?? {} }))
		.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

const golden = (name: string) =>
	new URL(`./fixtures/golden/${name}.xhtml`, import.meta.url);

describe.each(Object.entries(SAMPLES))("%s", (name, input) => {
	const xhtml = renderAccountsIxbrl(input);

	it("validates without findings", () => {
		expect(validateAccounts(input)).toEqual([]);
	});

	it("reads back exactly the input facts", () => {
		expect(sortFacts(readIxbrlFacts(xhtml, { periods: input.periods }))).toEqual(
			sortFacts(input.facts),
		);
	});

	it("passes the offline Companies House and HMRC document checks", () => {
		expect(checkIxbrlDocument(xhtml)).toEqual([]);
	});

	it("is deterministic and matches its golden sample", () => {
		expect(renderAccountsIxbrl(input)).toBe(xhtml);
		if (process.env["UPDATE_GOLDEN"]) writeFileSync(golden(name), xhtml);
		expect(xhtml).toBe(readFileSync(golden(name), "utf8"));
	});
});

describe("document details", () => {
	it("files filleted accounts with the s444(5A) statement and the filleted accounts type", () => {
		const xhtml = renderAccountsIxbrl(SAMPLES["small-filleted"]);
		expect(xhtml).toContain(
			"StatementThatDirectorsHaveElectedNotToDeliverProfitLossAccountUnderSection4445ACompaniesAct2006",
		);
		expect(xhtml).toContain(">core:FilletedAccounts<".replace("core", "bus"));
		expect(xhtml).not.toContain("Profit and loss account for");
	});

	it("files full accounts with a profit and loss account when it is delivered", () => {
		const xhtml = renderAccountsIxbrl(SAMPLES["small-pl"]);
		expect(xhtml).toContain(">bus:FullAccounts<");
		expect(xhtml).not.toContain("Section4445A");
		expect(xhtml).toContain("Profit and loss account for");
	});

	it("tags dormant accounts as dormant and never traded, with no employee count", () => {
		const xhtml = renderAccountsIxbrl(SAMPLES.dormant);
		expect(xhtml).toContain("Section480");
		expect(xhtml).toContain(">bus:EntityHasNeverTraded<");
		expect(xhtml).not.toContain("AverageNumberEmployeesDuringPeriod");
	});

	it("shows pence only when a figure has them", () => {
		expect(renderAccountsIxbrl(SAMPLES.micro)).toContain('decimals="0"');
		expect(renderAccountsIxbrl(SAMPLES["small-pl"])).toContain('decimals="2"');
	});

	it("writes only ASCII with numeric character references", () => {
		const xhtml = renderAccountsIxbrl({
			...SAMPLES.micro,
			entity: { ...SAMPLES.micro.entity, name: "Caf\u00e9 & Co \u2013 Ltd" },
		});
		expect(
			[...xhtml].every(
				(char) =>
					char === "\n" || char === "\t" || (char >= " " && char <= "~"),
			),
		).toBe(true);
		expect(xhtml).toContain("Caf&#233; &amp; Co &#8211; Ltd");
	});
});

const valueIn = (
	facts: UkFact[],
	concept: string,
	period: "current" | "prior",
	dimensions?: Record<string, string>,
) =>
	facts.find(
		(fact) =>
			fact.concept === concept &&
			fact.period === period &&
			JSON.stringify(fact.dimensions ?? {}) === JSON.stringify(dimensions ?? {}),
	)?.value;

describe("readIxbrlFacts on a real Companies House micro filing", () => {
	const xhtml = readFileSync(
		new URL("./fixtures/SC585421-micro-frs105.xhtml", import.meta.url),
		"utf8",
	);
	const facts = readIxbrlFacts(xhtml, {
		periods: {
			current: { start: "2021-05-01", end: "2022-04-30" },
			prior: { start: "2020-05-01", end: "2021-04-30" },
		},
	});

	it("reads the balance sheet in pence with signs applied", () => {
		expect(valueIn(facts, "Equity", "current")).toBe(-5_388_400);
		expect(valueIn(facts, "TotalAssetsLessCurrentLiabilities", "prior")).toBe(
			1_750_700,
		);
		expect(
			valueIn(facts, "Creditors", "current", {
				MaturitiesOrExpirationPeriodsDimension: "AfterOneYear",
			}),
		).toBe(3_664_200);
	});

	it("validates as input once the employee count moves to the notes", () => {
		// The real filing's facts, rebuilt through this package, satisfy every subtotal rule.
		const findings = validateAccounts({
			...SAMPLES.micro,
			entity: { ...SAMPLES.micro.entity, companyNumber: "SC585421" },
			periods: {
				current: { start: "2021-05-01", end: "2022-04-30" },
				prior: { start: "2020-05-01", end: "2021-04-30" },
			},
			facts,
		});
		expect(findings.filter((finding) => finding.severity === "error")).toEqual([]);
	});
});
