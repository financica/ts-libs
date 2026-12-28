import { execFileSync, spawnSync } from "node:child_process";
import { join } from "node:path";

const XSD = join(import.meta.dirname, "fixtures", "xsd");

export const hasXmllint = spawnSync("xmllint", ["--version"]).status === 0;
if (!hasXmllint) {
	console.warn(
		"xmllint not found: schema validation tests are skipped (install libxml2-utils)",
	);
}

export const SCHEMAS = {
	envelope: join(XSD, "Egov_ch-v2-0.xsd"),
	formSubmission: join(XSD, "forms", "FormSubmission-v2-11.xsd"),
	getSubmissionStatus: join(XSD, "forms", "GetSubmissionStatus-v2-9.xsd"),
	statusAck: join(XSD, "forms", "GetStatusAck-v1-1.xsd"),
} as const;

/** Validate `xml` against `schema` with xmllint; returns the error output, "" when valid. */
export const xmllint = (xml: string, schema: string): string => {
	const result = spawnSync(
		"xmllint",
		["--noout", "--nonet", "--schema", schema, "-"],
		{
			input: xml,
			encoding: "utf8",
		},
	);
	return result.status === 0 ? "" : result.stderr;
};

/** The single element inside `<Body>`, as a standalone document. */
export const bodyDocument = (envelope: string): string => {
	const match = /<Body>([\s\S]*)<\/Body>/.exec(envelope);
	if (match?.[1] === undefined) throw new Error("no Body");
	return match[1];
};

export const xpath = (xml: string, expression: string): string =>
	execFileSync("xmllint", ["--xpath", expression, "-"], {
		input: xml,
		encoding: "utf8",
	}).trim();
