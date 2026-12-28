import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { renderAccountsIxbrl } from "../src/index.js";
import { SAMPLES } from "./samples.js";

/**
 * Validates rendered documents with Arelle against the FRC taxonomy
 * packages: inline XBRL 1.1 (with the XHTML schema), XBRL 2.1, XBRL
 * Dimensions and calculations (Calc 1.1 round-to-nearest; the FRC suites
 * carry no calculation linkbase, so this guards against one appearing).
 *
 * Needs `UK_ARELLE` (the `arelleCmdLine` executable) and `UK_FRC_TAXONOMIES`
 * (a directory holding `FRC-2025-Taxonomy-v1.0.0.zip` and
 * `FRC-2026-Taxonomy-v1.0.0.zip` from frc.org.uk). Without them the suite
 * is skipped, unless `UK_ARELLE_REQUIRED` is set, as the CI job does.
 */
const arelle = process.env["UK_ARELLE"];
const taxonomies = process.env["UK_FRC_TAXONOMIES"];
const required = Boolean(process.env["UK_ARELLE_REQUIRED"]);
const configured = Boolean(arelle && taxonomies);

const run = promisify(execFile);
const workdir = configured ? mkdtempSync(join(tmpdir(), "uk-arelle-")) : "";

async function validate(name: string, xhtml: string, year: number): Promise<string[]> {
	const file = join(workdir, `${name}.xhtml`);
	const log = join(workdir, `${name}.log`);
	writeFileSync(file, xhtml);
	writeFileSync(log, "");
	await run(
		arelle ?? "",
		[
			"--packages",
			join(taxonomies ?? "", `FRC-${year}-Taxonomy-v1.0.0.zip`),
			"--internetConnectivity=offline",
			"--file",
			file,
			"--validate",
			"--calc=c11r",
			"--logLevel=warning",
			"--logFormat=%(levelname)s|%(messageCode)s|%(message)s",
			"--logFile",
			log,
		],
		{ maxBuffer: 64 * 1024 * 1024 },
	).catch(() => undefined);
	return readFileSync(log, "utf8")
		.split("\n")
		.filter((line) => line.trim() !== "");
}

const TIMEOUT = 120_000;

describe("Arelle configuration", () => {
	it.runIf(required)("is present where the suite is required", () => {
		expect({ arelle, taxonomies }).toEqual({
			arelle: expect.any(String),
			taxonomies: expect.any(String),
		});
	});
});

describe.runIf(configured)("validation by Arelle against the FRC taxonomy", () => {
	it.each(
		Object.entries(SAMPLES).flatMap(([name, input]) =>
			[2025, 2026].map((year) => [name, year, input] as const),
		),
	)(
		"finds nothing to report on %s (FRC %i)",
		async (name, year, input) => {
			const xhtml = renderAccountsIxbrl({
				...input,
				taxonomyYear: year as 2025 | 2026,
			});
			expect(await validate(`${name}-${year}`, xhtml, year)).toEqual([]);
		},
		TIMEOUT,
	);

	it(
		"reports a dimensionally invalid document, which calibrates it",
		async () => {
			const xhtml = renderAccountsIxbrl(SAMPLES.micro).replace(
				"core:WithinOneYear",
				"core:MotorVehicles",
			);
			const messages = await validate("broken", xhtml, 2026);
			expect(
				messages.some((line) =>
					line.includes("xbrldie:PrimaryItemDimensionallyInvalidError"),
				),
			).toBe(true);
		},
		TIMEOUT,
	);
});
