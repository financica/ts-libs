import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import SaxonJS from "saxon-js";

/**
 * The official PINT A-NZ validation artefacts, run on what this package
 * writes: the PINT rules (`PINT-UBL-validation-preprocessed`) and the A-NZ
 * jurisdiction rules (`PINT-jurisdiction-aligned-rules`), as published in
 * docs.peppol.eu/poac/aunz/pint-aunz/resources.zip. They are the checks an
 * Australian or New Zealand access point applies before it accepts a document.
 *
 * Needs `PINT_AUNZ_SCHEMATRON`, the folder holding the two `.xslt` files
 * (`trn-invoice/schematron` in the zip; the credit-note copies are the same
 * files). Without it the validation is skipped, unless
 * `PINT_AUNZ_SCHEMATRON_REQUIRED` is set, as the CI job does, in which case
 * its absence fails.
 */
const folder = process.env["PINT_AUNZ_SCHEMATRON"];
export const schematronRequired = Boolean(process.env["PINT_AUNZ_SCHEMATRON_REQUIRED"]);
export const schematronConfigured = Boolean(folder);

const RULE_SETS = [
	"PINT-UBL-validation-preprocessed",
	"PINT-jurisdiction-aligned-rules",
];

let compiled: string[] | null = null;

/** Compile the XSLT once to SaxonJS's executable form. */
const compile = (): string[] => {
	if (compiled) return compiled;
	const require = createRequire(import.meta.url);
	const xslt3 = join(require.resolve("xslt3/package.json"), "..", "xslt3.js");
	const out = mkdtempSync(join(tmpdir(), "pint-aunz-"));
	compiled = RULE_SETS.map((name) => {
		const source = join(folder ?? "", `${name}.xslt`);
		if (!existsSync(source))
			throw new Error(`PINT_AUNZ_SCHEMATRON has no ${name}.xslt`);
		const sef = join(out, `${name}.sef.json`);
		execFileSync(process.execPath, [
			xslt3,
			`-xsl:${source}`,
			`-export:${sef}`,
			"-nogo",
			"-relocate:on",
		]);
		return sef;
	});
	return compiled;
};

export interface SchematronFailure {
	id: string;
	flag: string;
	text: string;
}

/** Every failed assertion of both rule sets, fatal and warning alike. */
export const validatePintAunz = (xml: string): SchematronFailure[] =>
	compile().flatMap((sef) => {
		const report = SaxonJS.transform(
			{ stylesheetFileName: sef, sourceText: xml, destination: "serialized" },
			"sync",
		).principalResult;
		return [
			...report.matchAll(
				/<svrl:failed-assert\b([^>]*)>[\s\S]*?<svrl:text>([\s\S]*?)<\/svrl:text>/g,
			),
		].map((match) => ({
			id: /\bid="([^"]*)"/.exec(match[1] ?? "")?.[1] ?? "",
			flag: /\bflag="([^"]*)"/.exec(match[1] ?? "")?.[1] ?? "",
			text: (match[2] ?? "").trim(),
		}));
	});
