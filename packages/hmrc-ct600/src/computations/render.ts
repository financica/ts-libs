/**
 * Serialises a computations document as XHTML Inline XBRL 1.1.
 *
 * Follows the HMRC Corporation Tax Inline XBRL style guide v2.2: XHTML that is
 * well-formed XML with no named character entities beyond the five XML ones
 * (section 4.1 of the CT XBRL technical pack 2.0), embedded CSS only (3.6),
 * page breaks before major tables (3.7), a title of company name and report
 * type (3.10), ix:hidden kept to document metadata (3.11), transformation
 * registry 2011-07-31 (4.1), signs carried by the `sign` attribute and
 * brackets kept outside the tagged value (4.4), and context entities under
 * the Companies House scheme (5.1).
 */
import type { CtComputation, CtInput } from "../engine/types.js";
import { buildComputationsDocument, openingInstant, pounds, ukDate } from "./build.js";
import type { ComputationsCompany } from "./build.js";
import { contextId, documentFacts } from "./model.js";
import type { Cell, ComputationsDocument, ContextKey, Fact, Row } from "./model.js";
import {
	COMPANIES_HOUSE_SCHEME,
	CT_COMP_ENTRY_POINT,
	CT_COMP_NAMESPACE,
} from "./taxonomy.js";

const IX = "http://www.xbrl.org/2013/inlineXBRL";
const IXT = "http://www.xbrl.org/inlineXBRL/transformation/2011-07-31";

const STYLE = [
	"body{font-family:Arial,Helvetica,sans-serif;font-size:10pt;margin:2em;}",
	"h1{font-size:14pt;}h2{font-size:11pt;margin-top:1.5em;}",
	"table{border-collapse:collapse;margin-bottom:1em;min-width:60%;}",
	"td,th{padding:2px 8px;vertical-align:top;}",
	"th{text-align:right;font-weight:normal;font-style:italic;}",
	"td.n{text-align:right;white-space:nowrap;}",
	"tr.total td{font-weight:bold;border-top:1px solid #000;}",
	".break{page-break-before:always;}",
].join("");

/**
 * Renders the tax computations of one accounting period as an Inline XBRL
 * document on the HMRC ct-comp 2025 taxonomy, ready to attach to the CT600
 * (`XBRLsubmission/Computation`).
 */
export function renderComputationsIxbrl(
	input: CtInput,
	computation: CtComputation,
	company: ComputationsCompany,
): string {
	return serializeComputationsDocument(
		buildComputationsDocument(input, computation, company),
	);
}

export function serializeComputationsDocument(doc: ComputationsDocument): string {
	const facts = documentFacts(doc);
	const participators: string[] = [];
	const contexts = new Map<string, ContextKey>();
	for (const fact of facts) {
		if (
			fact.context.participator !== undefined &&
			!participators.includes(fact.context.participator)
		) {
			participators.push(fact.context.participator);
		}
		contexts.set(idOf(fact.context, participators), fact.context);
	}
	const usesPure = facts.some(
		(fact) => fact.value.kind === "rate" || fact.value.kind === "integer",
	);

	const contextXml = [...contexts.entries()]
		.map(([id, key]) => renderContext(id, key, doc))
		.join("\n");
	const units = [
		'<xbrli:unit id="GBP"><xbrli:measure>iso4217:GBP</xbrli:measure></xbrli:unit>',
		...(usesPure
			? [
					'<xbrli:unit id="pure"><xbrli:measure>xbrli:pure</xbrli:measure></xbrli:unit>',
				]
			: []),
	].join("\n");
	const hidden = doc.hidden.length
		? `<ix:hidden>\n${doc.hidden.map((fact) => renderFact(fact, participators)).join("\n")}\n</ix:hidden>\n`
		: "";

	const body: string[] = [];
	body.push(`<h1>${escapeText(doc.companyName)}</h1>`);
	body.push(
		`<p>Corporation Tax computation for the period ${escapeText(ukDate(doc.period.start))} to ${escapeText(ukDate(doc.period.end))}</p>`,
	);
	body.push(
		`<table>\n${doc.header.map((row) => renderRow(row, participators, false)).join("\n")}\n</table>`,
	);
	for (const table of doc.tables) {
		const head = table.columns
			? `<tr>${table.columns.map((column, index) => (index === 0 ? `<th></th>` : `<th>${escapeText(column)}</th>`)).join("")}</tr>\n`
			: "";
		body.push(
			`<h2${table.pageBreak ? ' class="break"' : ""}>${escapeText(table.heading)}</h2>\n<table>\n${head}${table.rows
				.map((row) => renderRow(row, participators, true))
				.join("\n")}\n</table>`,
		);
	}

	return `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:ix="${IX}" xmlns:ixt="${IXT}" xmlns:xbrli="http://www.xbrl.org/2003/instance" xmlns:xbrldi="http://xbrl.org/2006/xbrldi" xmlns:link="http://www.xbrl.org/2003/linkbase" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:iso4217="http://www.xbrl.org/2003/iso4217" xmlns:ct-comp="${CT_COMP_NAMESPACE}" xml:lang="en">
<head>
<meta http-equiv="Content-Type" content="text/html; charset=UTF-8"/>
<title>${escapeText(doc.title)}</title>
<style type="text/css">${STYLE}</style>
</head>
<body>
<div style="display:none">
<ix:header>
${hidden}<ix:references>
<link:schemaRef xlink:type="simple" xlink:href="${CT_COMP_ENTRY_POINT}"/>
</ix:references>
<ix:resources>
${contextXml}
${units}
</ix:resources>
</ix:header>
</div>
${body.join("\n")}
</body>
</html>
`;
}

function idOf(key: ContextKey, participators: readonly string[]): string {
	return contextId(
		key,
		key.participator === undefined
			? undefined
			: participators.indexOf(key.participator) + 1,
	);
}

function renderContext(id: string, key: ContextKey, doc: ComputationsDocument): string {
	const members: string[] = [];
	if (key.place === "trade") {
		members.push(explicit("BusinessTypeDimension", "Trade"));
		// The UK trade hypercube has no usable default for the territory.
		members.push(explicit("TerritoryDimension", "UK"));
		members.push(
			typed("BusinessNameDimension", "BusinessNameDomain", doc.tradeName),
		);
		if (key.lossReform)
			members.push(explicit("LossReformDimension", key.lossReform));
	} else {
		members.push(explicit("BusinessTypeDimension", "Company"));
		if (key.place === "participator" && key.participator !== undefined) {
			members.push(
				typed("ParticipatorDimension", "ParticipatorDomain", key.participator),
			);
		}
	}
	const period =
		key.time === "duration"
			? `<xbrli:startDate>${doc.period.start}</xbrli:startDate><xbrli:endDate>${doc.period.end}</xbrli:endDate>`
			: `<xbrli:instant>${key.time === "opening" ? openingInstant(doc.period.start) : doc.period.end}</xbrli:instant>`;
	return `<xbrli:context id="${id}"><xbrli:entity><xbrli:identifier scheme="${COMPANIES_HOUSE_SCHEME}">${escapeText(
		doc.companyNumber,
	)}</xbrli:identifier><xbrli:segment>${members.join("")}</xbrli:segment></xbrli:entity><xbrli:period>${period}</xbrli:period></xbrli:context>`;
}

const explicit = (dimension: string, member: string) =>
	`<xbrldi:explicitMember dimension="ct-comp:${dimension}">ct-comp:${member}</xbrldi:explicitMember>`;
const typed = (dimension: string, domain: string, value: string) =>
	`<xbrldi:typedMember dimension="ct-comp:${dimension}"><ct-comp:${domain}>${escapeText(value)}</ct-comp:${domain}></xbrldi:typedMember>`;

function renderRow(
	row: Row,
	participators: readonly string[],
	numeric: boolean,
): string {
	const cells = row.cells.map(
		(cell) =>
			`<td${numeric && cell.kind !== "text" ? ' class="n"' : ""}>${renderCell(cell, participators)}</td>`,
	);
	return `<tr${row.total ? ' class="total"' : ""}><td>${escapeText(row.label)}</td>${cells.join("")}</tr>`;
}

function renderCell(cell: Cell, participators: readonly string[]): string {
	switch (cell.kind) {
		case "text":
			return escapeText(cell.text);
		case "amount":
			return cell.bracketed || cell.pence < 0
				? `(${pounds(cell.pence)})`
				: pounds(cell.pence);
		case "rate":
			return percent(cell.basisPoints);
		case "fact":
			return renderFact(cell.fact, participators);
	}
}

function renderFact(fact: Fact, participators: readonly string[]): string {
	const name = `ct-comp:${fact.concept}`;
	const context = idOf(fact.context, participators);
	const value = fact.value;
	switch (value.kind) {
		case "monetary": {
			const sign = value.pence < 0 ? ' sign="-"' : "";
			const tag = `<ix:nonFraction name="${name}" contextRef="${context}" unitRef="GBP" decimals="2" format="ixt:numdotdecimal"${sign}>${pounds(value.pence)}</ix:nonFraction>`;
			return fact.bracketed || value.pence < 0 ? `(${tag})` : tag;
		}
		case "rate":
			// A rate is a fraction in XBRL (0.19); it is shown as a percentage, so scale -2.
			return `<ix:nonFraction name="${name}" contextRef="${context}" unitRef="pure" decimals="4" scale="-2" format="ixt:numdotdecimal">${percent(value.basisPoints)}</ix:nonFraction>`;
		case "integer":
			return `<ix:nonFraction name="${name}" contextRef="${context}" unitRef="pure" decimals="0">${value.value}</ix:nonFraction>`;
		case "string":
			return `<ix:nonNumeric name="${name}" contextRef="${context}">${escapeText(value.text)}</ix:nonNumeric>`;
		case "date":
			return `<ix:nonNumeric name="${name}" contextRef="${context}" format="ixt:datedaymonthyear">${ukDate(value.date)}</ix:nonNumeric>`;
		case "boolean":
			return value.value
				? `<ix:nonNumeric name="${name}" contextRef="${context}" format="ixt:booleantrue">Yes</ix:nonNumeric>`
				: `<ix:nonNumeric name="${name}" contextRef="${context}" format="ixt:booleanfalse">No</ix:nonNumeric>`;
		case "gYear":
			return `<ix:nonNumeric name="${name}" contextRef="${context}">${value.year}</ix:nonNumeric>`;
	}
}

/** Basis points as a percentage with two decimals: 3375 is "33.75". */
function percent(basisPoints: number): string {
	return `${Math.trunc(basisPoints / 100)}.${String(basisPoints % 100).padStart(2, "0")}`;
}

/**
 * Escapes text for XHTML: the XML specials, and every non-ASCII character as
 * a numeric reference, since named entities such as `&pound;` are not
 * well-formed XML (CT XBRL technical pack 2.0 section 4.1).
 */
export function escapeText(value: string): string {
	let out = "";
	for (const char of value) {
		const code = char.codePointAt(0) ?? 0;
		if (char === "&") out += "&amp;";
		else if (char === "<") out += "&lt;";
		else if (char === ">") out += "&gt;";
		else if (char === '"') out += "&quot;";
		else if (code > 0x7e) out += `&#${code};`;
		else if (code < 0x20 && char !== "\n" && char !== "\t") out += " ";
		else out += char;
	}
	return out;
}
