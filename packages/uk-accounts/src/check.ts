import { UkIxbrlReadError } from "./errors.js";
import {
	FRC,
	IX,
	parseInlineDocument,
	type InlineDocument,
	type InlineFact,
} from "./inline.js";
import { inlineFactPence } from "./read.js";

/**
 * A rule a rendered (or any) accounts document breaks, as Companies House or
 * HMRC would see it offline. Validation by an XBRL processor against the
 * taxonomy (schema, dimensions, iXBRL 1.1) is separate: see README.
 */
export interface UkDocumentFinding {
	severity: "error" | "warning";
	rule: string;
	message: string;
}

/**
 * HMRC joint filing validation checks v4.4a, check 3312, for the FRC 2022 to
 * 2026 FRS suites, with the Companies House accounts TIS v6.3 mandatory
 * elements (which add the company number and average employees).
 */
const MANDATORY = [
	"UKCompaniesHouseRegisteredNumber",
	"EntityCurrentLegalOrRegisteredName",
	"StartDateForPeriodCoveredByReport",
	"EndDateForPeriodCoveredByReport",
	"BalanceSheetDate",
	"EntityDormantTruefalse",
	"EntityTradingStatus",
	"AccountingStandardsApplied",
	"AccountsStatusAuditedOrUnaudited",
	"AccountsType",
	"LegalFormEntity",
	"DescriptionPrincipalActivities",
	"DateAuthorisationFinancialStatementsForIssue",
	"DirectorSigningFinancialStatements",
];

/** Companies House accounts TIS v6.3, "FRS unaudited accounts statements to the Balance sheet": key phrases, case-insensitive. */
const STATEMENT_PHRASES: Record<string, string[][]> = {
	StatementThatCompanyEntitledToExemptionFromAuditUnderSection477CompaniesAct2006RelatingToSmallCompanies:
		[["exempt", "exemption"], ["section 477 of the companies act 2006"]],
	StatementThatCompanyEntitledToExemptionFromAuditUnderSection480CompaniesAct2006RelatingToDormantCompanies:
		[["exempt", "exemption"], ["section 480 of the companies act 2006"]],
	StatementThatMembersHaveNotRequiredCompanyToObtainAnAudit: [
		[
			"members have not required the company to obtain an audit",
			"member has not required the company to obtain an audit",
		],
	],
	StatementThatDirectorsAcknowledgeTheirResponsibilitiesUnderCompaniesAct: [
		["directors acknowledge", "director acknowledges"],
		["responsibilities"],
		["companies act 2006", "the act"],
	],
};

const XML_ENTITIES = new Set(["amp", "lt", "gt", "quot", "apos"]);
/** HMRC iXBRL style guide: "GIF, JPG and PNG are the only widely supported image formats", embedded. */
const IMAGE_DATA_URI = /^data:image\/(?:png|jpeg|jpg|gif);base64,[A-Za-z0-9+/=\s]+$/;
/** HMRC iXBRL style guide recommends splitting a document that approaches 5 MB. */
const SIZE_WARNING_BYTES = 5 * 1024 * 1024;

function factsNamed(document: InlineDocument, local: string): InlineFact[] {
	return document.facts.filter(
		(fact) => fact.local === local && fact.uri !== undefined && FRC.test(fact.uri),
	);
}

function dimensionValue(
	document: InlineDocument,
	fact: InlineFact,
	dimension: string,
): string | undefined {
	return document.contexts.get(fact.contextRef)?.dimensions[dimension];
}

/**
 * The Companies House and HMRC rules on an accounts iXBRL document that can
 * be checked offline:
 *
 * - well-formed XML starting with the XML declaration and no DOCTYPE
 *   (Companies House accounts TIS v6.3; HMRC iXBRL style guide);
 * - no script, applet, frame, external stylesheet, external image or other
 *   external resource; images only as PNG, JPEG or GIF data URIs (HMRC
 *   style guide; CT Online XBRL technical pack 2.0);
 * - no named entity beyond the five of XML (HMRC style guide);
 * - the mandatory facts (joint filing validation checks v4.4a 3312, accounts
 *   TIS mandatory elements), the entity identifier matching the company
 *   number (3316), no inconsistent duplicate facts (3314);
 * - the balance sheet statements and their key phrases (accounts TIS).
 */
export function checkIxbrlDocument(xhtml: string): UkDocumentFinding[] {
	const findings: UkDocumentFinding[] = [];
	const error = (rule: string, message: string) =>
		findings.push({ severity: "error", rule, message });

	if (!xhtml.startsWith("<?xml version=")) {
		error(
			"CH TIS v6.3 (XML declaration)",
			"The document must start with the XML declaration, with nothing before it.",
		);
	}
	if (/<!DOCTYPE/i.test(xhtml))
		error("HMRC iXBRL style guide", "The document must not have a DOCTYPE.");
	const bytes = new TextEncoder().encode(xhtml).length;
	if (bytes > SIZE_WARNING_BYTES) {
		findings.push({
			severity: "warning",
			rule: "HMRC iXBRL style guide",
			message: `The document is ${bytes} bytes; HMRC recommends splitting documents approaching 5 MB.`,
		});
	}
	for (const match of xhtml.matchAll(/&([A-Za-z][A-Za-z0-9]*);/g)) {
		if (!XML_ENTITIES.has(match[1] ?? "")) {
			error(
				"HMRC iXBRL style guide",
				`Named entity &${match[1]}; is not allowed; use a numeric character reference.`,
			);
			break;
		}
	}

	let document: InlineDocument;
	try {
		document = parseInlineDocument(xhtml);
	} catch (cause) {
		if (cause instanceof UkIxbrlReadError) {
			error("CH TIS v6.3 (well-formed XHTML)", cause.message);
			return findings;
		}
		throw cause;
	}

	for (const element of document.elements) {
		const name = element.local.toLowerCase();
		if (
			[
				"script",
				"applet",
				"object",
				"embed",
				"iframe",
				"frame",
				"frameset",
				"base",
			].includes(name)
		) {
			error("HMRC iXBRL style guide", `<${element.local}> is not allowed.`);
		}
		if (name === "link" && element.uri !== "http://www.xbrl.org/2003/linkbase") {
			error(
				"HMRC iXBRL style guide",
				"CSS must be embedded; <link> to an external resource is not allowed.",
			);
		}
		for (const [attribute, value] of Object.entries(element.attributes)) {
			const lower = attribute.toLowerCase();
			if (lower.startsWith("on"))
				error(
					"HMRC iXBRL style guide",
					`Script attribute ${attribute} is not allowed.`,
				);
			if (
				lower === "src" ||
				lower === "href" ||
				lower === "data" ||
				lower === "background"
			) {
				if (name === "img" && lower === "src") {
					if (!IMAGE_DATA_URI.test(value.trim())) {
						error(
							"HMRC iXBRL style guide",
							"Images must be embedded as PNG, JPEG or GIF data URIs.",
						);
					}
				} else if (!value.startsWith("#")) {
					error(
						"HMRC iXBRL style guide",
						`${attribute}="${value.slice(0, 60)}" refers to a resource outside the document.`,
					);
				}
			}
			if (lower === "style" && /url\s*\(|@import/i.test(value)) {
				error(
					"HMRC iXBRL style guide",
					"Inline styles must not load external resources.",
				);
			}
		}
	}
	for (const style of xhtml.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)) {
		if (/@import|url\s*\(\s*['"]?(?!data:)/i.test(style[1] ?? "")) {
			error(
				"HMRC iXBRL style guide",
				"Embedded CSS must not import or load external resources.",
			);
		}
	}
	if (
		!document.facts.length ||
		!document.elements.some(
			(element) => element.uri !== undefined && IX.has(element.uri),
		)
	) {
		error("CH TIS v6.3 (valid iXBRL)", "The document has no inline XBRL facts.");
		return findings;
	}

	// Mandatory facts, current period.
	for (const concept of MANDATORY) {
		if (factsNamed(document, concept).length === 0) {
			error("HMRC JFVC v4.4a 3312", `${concept} is mandatory and missing.`);
		}
	}
	const dormant = factsNamed(document, "EntityDormantTruefalse").some(
		(fact) => fact.text.trim() === "true",
	);
	const neverTraded = factsNamed(document, "EntityTradingStatus").some(
		(fact) =>
			dimensionValue(document, fact, "EntityTradingStatusDimension") ===
			"EntityHasNeverTraded",
	);
	if (
		!(dormant && neverTraded) &&
		factsNamed(document, "AverageNumberEmployeesDuringPeriod").length === 0
	) {
		error(
			"CH TIS v6.3 (mandatory elements)",
			"AverageNumberEmployeesDuringPeriod is mandatory unless dormant and never traded.",
		);
	}

	// 3316: the context entity matches the company number.
	const number = factsNamed(
		document,
		"UKCompaniesHouseRegisteredNumber",
	)[0]?.text.trim();
	for (const [id, context] of document.contexts) {
		if (context.identifier?.scheme !== "http://www.companieshouse.gov.uk/") {
			error(
				"HMRC JFVC v4.4a 3316",
				`Context ${id} does not use the scheme http://www.companieshouse.gov.uk/.`,
			);
		} else if (number !== undefined && context.identifier.value !== number) {
			error(
				"HMRC JFVC v4.4a 3316",
				`Context ${id} identifies ${context.identifier.value}, not company ${number}.`,
			);
		}
	}

	// 3314: no inconsistent duplicates.
	const values = new Map<string, string>();
	for (const fact of document.facts) {
		if (fact.nil) continue;
		let value: string;
		if (fact.kind === "nonFraction") {
			try {
				value = String(inlineFactPence(fact));
			} catch (cause) {
				error(
					"CH TIS v6.3 (valid iXBRL)",
					cause instanceof Error ? cause.message : String(cause),
				);
				continue;
			}
		} else {
			value = fact.text.trim();
		}
		const key = `${fact.uri}|${fact.local}|${fact.contextRef}|${fact.unitRef ?? ""}`;
		const before = values.get(key);
		if (before !== undefined && before !== value) {
			error(
				"HMRC JFVC v4.4a 3314",
				`${fact.local} has two values in context ${fact.contextRef}.`,
			);
		}
		values.set(key, value);
	}

	// Balance sheet statements.
	const micro = factsNamed(document, "AccountingStandardsApplied").some(
		(fact) =>
			dimensionValue(document, fact, "AccountingStandardsDimension") ===
			"Micro-entities",
	);
	const has = (concept: string) => factsNamed(document, concept).length > 0;
	const required = [
		dormant
			? "StatementThatCompanyEntitledToExemptionFromAuditUnderSection480CompaniesAct2006RelatingToDormantCompanies"
			: "StatementThatCompanyEntitledToExemptionFromAuditUnderSection477CompaniesAct2006RelatingToSmallCompanies",
		"StatementThatMembersHaveNotRequiredCompanyToObtainAnAudit",
		"StatementThatDirectorsAcknowledgeTheirResponsibilitiesUnderCompaniesAct",
	];
	for (const concept of required) {
		if (!has(concept))
			error("CH TIS v6.3 (balance sheet statements)", `${concept} is required.`);
	}
	for (const [concept, phrases] of Object.entries(STATEMENT_PHRASES)) {
		for (const fact of factsNamed(document, concept)) {
			const text = fact.text.toLowerCase().replace(/\s+/g, " ");
			if (
				!phrases.every((alternatives) =>
					alternatives.some((phrase) => text.includes(phrase)),
				)
			) {
				error(
					"CH TIS v6.3 (balance sheet statements)",
					`${concept} lacks a required key phrase.`,
				);
			}
		}
	}
	const regime = factsNamed(
		document,
		"StatementThatAccountsHaveBeenPreparedInAccordanceWithProvisionsSmallCompaniesRegime",
	);
	if (regime.length === 0) {
		error(
			"CH TIS v6.3 (balance sheet statements)",
			"The small companies regime or micro-entity provisions statement is required.",
		);
	}
	const profitAndLoss = factsNamed(document, "ProfitLoss").some(
		(fact) =>
			Object.keys(document.contexts.get(fact.contextRef)?.dimensions ?? {})
				.length === 0,
	);
	for (const fact of regime) {
		const text = fact.text.toLowerCase().replace(/\s+/g, " ");
		const phrases = micro
			? ["prepared", "in accordance with", "provisions", "micro"]
			: ["prepared in accordance with", "provisions", "small companies"];
		if (!phrases.every((phrase) => text.includes(phrase))) {
			error(
				"CH TIS v6.3 (balance sheet statements)",
				"The regime statement lacks a required key phrase.",
			);
		}
		if (micro && !dormant && !profitAndLoss && !text.includes("small companies")) {
			error(
				"CH TIS v6.3 (micro-entity accounts)",
				"A trading micro-entity that does not deliver its profit and loss account must also mention the small companies regime.",
			);
		}
	}
	return findings;
}
