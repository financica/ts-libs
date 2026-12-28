import { UkAccountsRefusedError } from "./errors.js";
import {
	isLine,
	isMemberLines,
	type NoteFamily,
	type Row,
	type StatementLayout,
} from "./layout.js";
import {
	dimensionKey,
	factKey,
	planAccounts,
	type AccountsPlan,
	type PlacedFact,
} from "./plan.js";
import type { UkAccountsInput, UkPeriod } from "./types.js";
import { escapeXml, formatPence, longDate } from "./xml.js";

/** Context entity identifier scheme (HMRC joint filing validation checks v4.4a, 3312 and 3316). */
export const COMPANIES_HOUSE_SCHEME = "http://www.companieshouse.gov.uk/";

const NS = {
	xhtml: "http://www.w3.org/1999/xhtml",
	ix: "http://www.xbrl.org/2013/inlineXBRL",
	ixt2: "http://www.xbrl.org/inlineXBRL/transformation/2011-07-31",
	xbrli: "http://www.xbrl.org/2003/instance",
	xbrldi: "http://xbrl.org/2006/xbrldi",
	link: "http://www.xbrl.org/2003/linkbase",
	xlink: "http://www.w3.org/1999/xlink",
	iso4217: "http://www.xbrl.org/2003/iso4217",
};

/** Default when the input gives none; HMRC joint filing validation checks v4.4a accept this exact value (check 3312). */
export const NO_PRINCIPAL_ACTIVITY = "No description of principal activity";

type PeriodRef =
	| "currentDuration"
	| "priorDuration"
	| "currentInstant"
	| "priorInstant";

interface Context {
	id: string;
	period: { instant: string } | { start: string; end: string };
	dimensions: Record<string, string>;
}

const CSS = `
body { font-family: "Helvetica Neue", Arial, sans-serif; font-size: 10pt; color: #000; background: #fff; margin: 0; }
.page { max-width: 180mm; margin: 0 auto; padding: 15mm 15mm 20mm; page-break-after: always; }
.page:last-child { page-break-after: auto; }
h1 { font-size: 16pt; margin: 0 0 4pt; }
h2 { font-size: 12pt; margin: 18pt 0 6pt; }
h3 { font-size: 10pt; margin: 12pt 0 4pt; }
p { margin: 4pt 0; }
.cover { text-align: center; padding-top: 60mm; }
.muted { color: #444; }
table { border-collapse: collapse; width: 100%; margin: 6pt 0; }
th, td { padding: 2pt 4pt; vertical-align: bottom; }
th { font-weight: bold; text-align: right; }
th.label, td.label { text-align: left; }
td.amount { text-align: right; white-space: nowrap; width: 22%; }
td.indent { padding-left: 14pt; }
tr.subtotal td.amount { border-top: 1px solid #000; }
tr.total td { font-weight: bold; }
tr.total td.amount { border-top: 1px solid #000; border-bottom: 3px double #000; }
tr.heading td { font-weight: bold; padding-top: 8pt; }
.statements { margin-top: 14pt; }
.signature { margin-top: 18pt; }
`;

function daysBetween(start: string, end: string): number {
	return (
		(Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) /
			86_400_000 +
		1
	);
}

/** "year" for a period of twelve months, give or take the 52/53-week practice (s390(3)); "period" otherwise. */
function periodWord(period: UkPeriod): "year" | "period" {
	const days = daysBetween(period.start, period.end);
	return days >= 358 && days <= 372 ? "year" : "period";
}

class Renderer {
	private readonly plan: AccountsPlan;
	private readonly input: UkAccountsInput;
	private readonly contexts = new Map<string, Context>();
	private readonly units = new Set<string>();
	private readonly currency: string;
	private readonly wholePounds: boolean;
	private readonly byKey = new Map<string, PlacedFact>();
	private readonly hidden: string[] = [];

	constructor(plan: AccountsPlan) {
		this.plan = plan;
		this.input = plan.input;
		this.currency = plan.input.currency ?? "GBP";
		// Whole pounds, as nearly every filing shows them, unless a figure has pence.
		this.wholePounds = plan.facts.every((entry) => entry.fact.value % 100 === 0);
		for (const entry of plan.facts) {
			this.byKey.set(
				factKey(entry.fact.concept, entry.dimensions, entry.fact.period),
				entry,
			);
		}
	}

	private periodOf(ref: PeriodRef): Context["period"] {
		const { current, prior } = this.input.periods;
		switch (ref) {
			case "currentDuration":
				return { start: current.start, end: current.end };
			case "currentInstant":
				return { instant: current.end };
			case "priorDuration":
				if (!prior) throw new Error("no prior period");
				return { start: prior.start, end: prior.end };
			case "priorInstant":
				if (!prior) throw new Error("no prior period");
				return { instant: prior.end };
		}
	}

	/** The id of the context for a period and explicit dimensions, created on first use. */
	private context(ref: PeriodRef, dimensions: Record<string, string> = {}): string {
		const key = `${ref}|${dimensionKey(dimensions)}`;
		let context = this.contexts.get(key);
		if (!context) {
			context = {
				id: `c${this.contexts.size + 1}`,
				period: this.periodOf(ref),
				dimensions,
			};
			this.contexts.set(key, context);
		}
		return context.id;
	}

	private qname(name: string): string {
		return this.plan.taxonomy.qname(name);
	}

	/** A text, date or flag fact. */
	private nonNumeric(
		concept: string,
		content: string,
		options: {
			ref?: PeriodRef;
			dimensions?: Record<string, string>;
			format?: string;
			hidden?: boolean;
		} = {},
	): string {
		const contextRef = this.context(
			options.ref ?? "currentDuration",
			options.dimensions ?? {},
		);
		const format = options.format ? ` format="${options.format}"` : "";
		const tag = `<ix:nonNumeric name="${this.qname(concept)}" contextRef="${contextRef}"${format}>${escapeXml(content)}</ix:nonNumeric>`;
		if (options.hidden) {
			this.hidden.push(tag);
			return "";
		}
		return tag;
	}

	private dateFact(concept: string, iso: string, hidden = false): string {
		return this.nonNumeric(concept, longDate(iso), {
			ref: "currentInstant",
			format: "ixt2:datedaymonthyearen",
			hidden,
		});
	}

	/**
	 * A monetary fact as a table cell's content. `deduct` prints the figure
	 * as a deduction: a positive amount in brackets, outside the tag, which
	 * carries the value as tagged.
	 */
	private amount(entry: PlacedFact | undefined, deduct = false): string {
		if (!entry) return "";
		const { fact } = entry;
		const item = this.plan.taxonomy.item(fact.concept);
		if (!item) throw new Error(`${fact.concept} vanished from the taxonomy`);
		const ref: PeriodRef =
			item.periodType === "instant"
				? fact.period === "current"
					? "currentInstant"
					: "priorInstant"
				: fact.period === "current"
					? "currentDuration"
					: "priorDuration";
		const contextRef = this.context(ref, entry.dimensions);
		this.units.add(this.currency);
		const zero = fact.value === 0;
		const text = zero ? "-" : formatPence(Math.abs(fact.value), this.wholePounds);
		const format = zero ? "ixt2:zerodash" : "ixt2:numdotdecimal";
		const sign = fact.value < 0 ? ' sign="-"' : "";
		const tag = `<ix:nonFraction name="${this.qname(fact.concept)}" contextRef="${contextRef}" unitRef="${this.currency}" decimals="${this.wholePounds ? 0 : 2}" format="${format}"${sign}>${text}</ix:nonFraction>`;
		const shown = deduct ? -fact.value : fact.value;
		return shown < 0 ? `(${tag})` : tag;
	}

	private employees(count: number, period: "current" | "prior"): string {
		const contextRef = this.context(
			period === "current" ? "currentDuration" : "priorDuration",
		);
		this.units.add("pure");
		const decimals = Number.isInteger(count) ? 0 : 2;
		const text = Number.isInteger(count) ? String(count) : count.toFixed(2);
		return `<ix:nonFraction name="${this.qname("AverageNumberEmployeesDuringPeriod")}" contextRef="${contextRef}" unitRef="pure" decimals="${decimals}" format="ixt2:numdotdecimal">${text}</ix:nonFraction>`;
	}

	private get hasPrior(): boolean {
		return this.input.periods.prior != null;
	}

	private columnHeads(): string {
		const symbol = this.currency === "GBP" ? "&#163;" : this.currency;
		const { current, prior } = this.input.periods;
		const head = (period: UkPeriod) =>
			`<th>${escapeXml(longDate(period.end))}<br/>${symbol}</th>`;
		return `<tr><th class="label"></th>${head(current)}${prior ? head(prior) : ""}</tr>`;
	}

	private statementRows(layout: StatementLayout): string {
		const out: string[] = [];
		const cells = (pick: (period: "current" | "prior") => string) =>
			`<td class="amount">${pick("current")}</td>${this.hasPrior ? `<td class="amount">${pick("prior")}</td>` : ""}`;
		const lineFact = (key: string, period: "current" | "prior", member?: string) =>
			this.plan.facts.find(
				(entry) =>
					entry.fact.period === period &&
					entry.placement.where !== "note" &&
					entry.placement.statement === layout.id &&
					entry.placement.key === key &&
					(member === undefined
						? entry.placement.where === "line"
						: entry.placement.where === "memberLine" &&
							entry.placement.member === member),
			);
		for (const row of layout.rows as Row[]) {
			if (isLine(row)) {
				const current = lineFact(row.key, "current");
				const prior = lineFact(row.key, "prior");
				if (!current && !prior) continue;
				const indent = row.indent ? " indent" : "";
				out.push(
					`<tr class="${row.kind}"><td class="label${indent}">${escapeXml(row.label)}</td>${cells(
						(period) =>
							this.amount(
								period === "current" ? current : prior,
								row.deduct,
							),
					)}</tr>`,
				);
			} else if (isMemberLines(row)) {
				for (const member of row.members) {
					const current = lineFact(row.key, "current", member);
					const prior = lineFact(row.key, "prior", member);
					if (!current && !prior) continue;
					const label = this.plan.taxonomy.memberLabel(member) ?? member;
					out.push(
						`<tr class="item"><td class="label indent">${escapeXml(label)}</td>${cells(
							(period) =>
								this.amount(period === "current" ? current : prior),
						)}</tr>`,
					);
				}
			} else {
				out.push(
					`<tr class="heading"><td class="label" colspan="${this.hasPrior ? 3 : 2}">${escapeXml(row.heading)}</td></tr>`,
				);
			}
		}
		return out.join("\n");
	}

	private memberText(dimension: string, member: string): string {
		if (dimension === "EntityOfficersDimension") {
			const match = /^Director(\d+)$/.exec(member);
			const name = match
				? this.input.entity.directors[Number(match[1]) - 1]
				: undefined;
			if (name) return name;
		}
		return this.plan.taxonomy.memberLabel(member) ?? member;
	}

	private dimensionText(dimensions: Record<string, string>): string {
		return Object.keys(dimensions)
			.sort()
			.map((dimension) => this.memberText(dimension, dimensions[dimension] ?? ""))
			.join(", ");
	}

	private noteTable(note: NoteFamily, entries: PlacedFact[]): string {
		const labelOf = (concept: string) =>
			note.concepts.find(([name]) => name === concept)?.[1] ?? concept;
		const conceptOrder = (concept: string) =>
			note.concepts.findIndex(([name]) => name === concept);
		if (note.shape.kind === "comparative") {
			const rows = new Map<
				string,
				{ concept: string; dimensions: Record<string, string> }
			>();
			for (const entry of entries) {
				rows.set(`${entry.fact.concept}|${dimensionKey(entry.dimensions)}`, {
					concept: entry.fact.concept,
					dimensions: entry.dimensions,
				});
			}
			const ordered = [...rows.values()].sort(
				(a, b) =>
					conceptOrder(a.concept) - conceptOrder(b.concept) ||
					this.dimensionText(a.dimensions).localeCompare(
						this.dimensionText(b.dimensions),
					),
			);
			const body = ordered.map(({ concept, dimensions }) => {
				const label =
					labelOf(concept) +
					(Object.keys(dimensions).length
						? ` (${this.dimensionText(dimensions)})`
						: "");
				const cell = (period: "current" | "prior") =>
					`<td class="amount">${this.amount(this.byKey.get(factKey(concept, dimensions, period)))}</td>`;
				return `<tr class="item"><td class="label">${escapeXml(label)}</td>${cell("current")}${this.hasPrior ? cell("prior") : ""}</tr>`;
			});
			return `<table>${this.columnHeads()}\n${body.join("\n")}</table>`;
		}
		// Movement table: one column per combination of the note's axes, the
		// undimensioned total last.
		const columns = new Map<string, Record<string, string>>();
		for (const entry of entries)
			columns.set(dimensionKey(entry.dimensions), entry.dimensions);
		const columnList = [...columns.entries()].sort(([a, da], [b, db]) => {
			if (a === "") return 1;
			if (b === "") return -1;
			return this.dimensionText(da).localeCompare(this.dimensionText(db));
		});
		const rowSpecs: [string, "current" | "prior"][] = note.shape.rows.filter(
			([concept, period]) =>
				entries.some(
					(entry) =>
						entry.fact.concept === concept && entry.fact.period === period,
				),
		);
		for (const entry of entries) {
			if (
				!rowSpecs.some(
					([concept, period]) =>
						concept === entry.fact.concept && period === entry.fact.period,
				)
			) {
				rowSpecs.push([entry.fact.concept, entry.fact.period]);
			}
		}
		const symbol = this.currency === "GBP" ? "&#163;" : this.currency;
		const head = `<tr><th class="label"></th>${columnList
			.map(
				([key, dims]) =>
					`<th>${key === "" ? "Total" : escapeXml(this.dimensionText(dims))}<br/>${symbol}</th>`,
			)
			.join("")}</tr>`;
		const { current, prior } = this.input.periods;
		const body = rowSpecs.map(([concept, period]) => {
			const item = this.plan.taxonomy.item(concept);
			const label =
				item?.periodType === "instant"
					? `${labelOf(concept)} at ${longDate(period === "current" ? current.end : (prior?.end ?? ""))}`
					: `${labelOf(concept)}${period === "prior" ? " (prior period)" : ""}`;
			const cells = columnList
				.map(
					([, dims]) =>
						`<td class="amount">${this.amount(this.byKey.get(factKey(concept, dims, period)))}</td>`,
				)
				.join("");
			return `<tr class="item"><td class="label">${escapeXml(label)}</td>${cells}</tr>`;
		});
		return `<table>${head}\n${body.join("\n")}</table>`;
	}

	private statementsBlock(): string {
		const { statements, framework, entity, periods } = this.input;
		const word = periodWord(periods.current);
		const end = longDate(periods.current.end);
		const single = entity.directors.length === 1;
		const parts: string[] = [];
		const p = (concept: string, text: string) =>
			parts.push(`<p>${this.nonNumeric(concept, text)}</p>`);
		if (statements.auditExemption === "s480") {
			p(
				"StatementThatCompanyEntitledToExemptionFromAuditUnderSection480CompaniesAct2006RelatingToDormantCompanies",
				`For the ${word} ending ${end} the company was entitled to exemption from audit under section 480 of the Companies Act 2006 relating to dormant companies.`,
			);
		} else {
			p(
				"StatementThatCompanyEntitledToExemptionFromAuditUnderSection477CompaniesAct2006RelatingToSmallCompanies",
				`For the ${word} ending ${end} the company was entitled to exemption from audit under section 477 of the Companies Act 2006 relating to small companies.`,
			);
		}
		p(
			"StatementThatMembersHaveNotRequiredCompanyToObtainAnAudit",
			`The members have not required the company to obtain an audit of its accounts for the ${word} in question in accordance with section 476 of the Companies Act 2006.`,
		);
		p(
			"StatementThatDirectorsAcknowledgeTheirResponsibilitiesUnderCompaniesAct",
			`${single ? "The director acknowledges their" : "The directors acknowledge their"} responsibilities for complying with the requirements of the Companies Act 2006 with respect to accounting records and the preparation of accounts.`,
		);
		const delivered = !statements.profitAndLossFiled && this.input.dormant == null;
		// s414(3); and s444(5) when the profit and loss account is not delivered.
		const regime =
			framework === "FRS105"
				? `These accounts have been prepared in accordance with the micro-entity provisions${delivered ? " and are delivered in accordance with the provisions applicable to companies subject to the small companies regime" : ""}.`
				: `These accounts have been prepared in accordance with the provisions applicable to companies subject to the small companies regime${delivered ? " and are delivered in accordance with those provisions" : ""}.`;
		p(
			"StatementThatAccountsHaveBeenPreparedInAccordanceWithProvisionsSmallCompaniesRegime",
			regime,
		);
		if (delivered) {
			p(
				"StatementThatDirectorsHaveElectedNotToDeliverProfitLossAccountUnderSection4445ACompaniesAct2006",
				`In accordance with section 444 of the Companies Act 2006 the ${single ? "director has" : "directors have"} elected not to deliver a copy of the profit and loss account.`,
			);
		}
		return `<div class="statements">${parts.join("\n")}</div>`;
	}

	private hiddenFacts(): void {
		const { input } = this;
		const dormant = input.dormant != null;
		this.nonNumeric("EntityDormantTruefalse", dormant ? "true" : "false", {
			hidden: true,
		});
		this.nonNumeric("AccountsStatusAuditedOrUnaudited", "", {
			dimensions: { AccountsStatusDimension: "AuditExempt-NoAccountantsReport" },
			hidden: true,
		});
		this.nonNumeric("AccountsType", "", {
			dimensions: {
				AccountsTypeDimension:
					!input.statements.profitAndLossFiled && !dormant
						? "FilletedAccounts"
						: "FullAccounts",
			},
			hidden: true,
		});
		this.nonNumeric("AccountingStandardsApplied", "", {
			dimensions: {
				AccountingStandardsDimension:
					input.framework === "FRS105" ? "Micro-entities" : "SmallEntities",
			},
			hidden: true,
		});
		this.nonNumeric("LegalFormEntity", "", {
			dimensions: {
				LegalFormEntityDimension:
					input.entity.legalForm ?? "PrivateLimitedCompanyLtd",
			},
			hidden: true,
		});
		// The default member (EntityTradingDefault) is never reported: a trading
		// company's status fact carries no dimension.
		const trading = !dormant
			? {}
			: {
					EntityTradingStatusDimension: input.dormant?.neverTraded
						? "EntityHasNeverTraded"
						: "EntityNoLongerTradingButTradedInPast",
				};
		this.nonNumeric("EntityTradingStatus", "", {
			dimensions: trading,
			hidden: true,
		});
		this.dateFact(
			"StartDateForPeriodCoveredByReport",
			input.periods.current.start,
			true,
		);
		if (input.periods.prior) {
			this.nonNumeric(
				"StartDateForPriorPeriod",
				longDate(input.periods.prior.start),
				{
					ref: "currentInstant",
					format: "ixt2:datedaymonthyearen",
					hidden: true,
				},
			);
			this.nonNumeric(
				"EndDateForPriorPeriod",
				longDate(input.periods.prior.end),
				{
					ref: "currentInstant",
					format: "ixt2:datedaymonthyearen",
					hidden: true,
				},
			);
		}
		const signing =
			input.entity.directors.indexOf(input.entity.signingDirector) + 1;
		this.nonNumeric("DirectorSigningFinancialStatements", "", {
			dimensions: { EntityOfficersDimension: `Director${signing}` },
			hidden: true,
		});
		if (input.entity.countryOfIncorporation) {
			this.nonNumeric("CountryFormationOrIncorporation", "", {
				dimensions: {
					CountriesRegionsDimension: input.entity.countryOfIncorporation,
				},
				hidden: true,
			});
		}
		if (input.software?.name) {
			this.nonNumeric("NameProductionSoftware", input.software.name, {
				hidden: true,
			});
			if (input.software.version) {
				this.nonNumeric("VersionProductionSoftware", input.software.version, {
					hidden: true,
				});
			}
		}
		if (dormant) {
			this.nonNumeric(
				"CompanyHasActedAsAnAgentDuringPeriodTruefalse",
				input.notes?.dormantActedAsAgent ? "true" : "false",
				{
					hidden: true,
				},
			);
		}
	}

	private coverPage(): string {
		const { entity, periods, framework } = this.input;
		const word = periodWord(periods.current);
		const address = entity.registeredOffice;
		const office = { EntityContactTypeDimension: "RegisteredOffice" };
		const lines: [string, string | null | undefined][] = address
			? [
					["AddressLine1", address.line1],
					["AddressLine2", address.line2],
					["AddressLine3", address.line3],
					["PrincipalLocation-CityOrTown", address.town],
					["CountyRegion", address.county],
					["PostalCodeZip", address.postcode],
				]
			: [];
		const addressLines = lines
			.flatMap(([concept, text]) =>
				text?.trim()
					? [
							`<p>${this.nonNumeric(concept, text.trim(), { dimensions: office })}</p>`,
						]
					: [],
			)
			.join("\n");
		const directors = entity.directors
			.map(
				(name, index) =>
					`<p>${this.nonNumeric("NameEntityOfficer", name, { dimensions: { EntityOfficersDimension: `Director${index + 1}` } })}</p>`,
			)
			.join("\n");
		const standard = framework === "FRS105" ? "FRS 105" : "FRS 102 Section 1A";
		return `<div class="page cover">
<h1>${this.nonNumeric("EntityCurrentLegalOrRegisteredName", entity.name)}</h1>
<p>Company registration number ${this.nonNumeric("UKCompaniesHouseRegisteredNumber", entity.companyNumber)}</p>
<h2>Unaudited financial statements</h2>
<p>for the ${word} ended ${this.dateFact("EndDateForPeriodCoveredByReport", periods.current.end)}</p>
<p class="muted">Prepared under ${standard}</p>
${address ? `<h3>Registered office</h3>\n${addressLines}` : ""}
<h3>${entity.directors.length === 1 ? "Director" : "Directors"}</h3>
${directors}
</div>`;
	}

	private profitAndLossPage(layout: StatementLayout): string {
		const word = periodWord(this.input.periods.current);
		return `<div class="page">
<h1>${escapeXml(this.input.entity.name)}</h1>
<h2>${escapeXml(layout.title)} for the ${word} ended ${escapeXml(longDate(this.input.periods.current.end))}</h2>
<table>${this.columnHeads()}
${this.statementRows(layout)}</table>
</div>`;
	}

	private balanceSheetPage(): string {
		const { entity } = this.input;
		return `<div class="page">
<h1>${escapeXml(entity.name)}</h1>
<p>Company registration number ${escapeXml(entity.companyNumber)}</p>
<h2>Balance sheet as at ${this.dateFact("BalanceSheetDate", this.input.periods.current.end)}</h2>
<table>${this.columnHeads()}
${this.statementRows(this.plan.balanceSheet)}</table>
${this.statementsBlock()}
<div class="signature">
<p>These financial statements were approved by the board of directors and authorised for issue on ${this.dateFact("DateAuthorisationFinancialStatementsForIssue", entity.approvalDate)}, and are signed on behalf of the board by:</p>
<p>${escapeXml(entity.signingDirector)}<br/>Director</p>
</div>
</div>`;
	}

	private notesPage(): string {
		const { input } = this;
		const notes = input.notes ?? {};
		const sections: string[] = [];
		let number = 0;
		const section = (title: string, body: string) => {
			number += 1;
			sections.push(`<h3>${number}. ${escapeXml(title)}</h3>\n${body}`);
		};
		const country = input.entity.countryOfIncorporation
			? ` and incorporated in ${escapeXml(this.plan.taxonomy.memberLabel(input.entity.countryOfIncorporation) ?? input.entity.countryOfIncorporation)}`
			: "";
		const activity = input.entity.principalActivity?.trim();
		section(
			"General information",
			`<p>${escapeXml(input.entity.name)} is a private company limited by shares${country}.</p>
<p>${activity ? `Principal activity: ${this.nonNumeric("DescriptionPrincipalActivities", activity)}` : `${this.nonNumeric("DescriptionPrincipalActivities", NO_PRINCIPAL_ACTIVITY, { hidden: true })}`}</p>`,
		);
		const compliance =
			notes.complianceStatement?.trim() ||
			(input.framework === "FRS105"
				? "These financial statements have been prepared in accordance with FRS 105 The Financial Reporting Standard applicable to the Micro-entities Regime and the Companies Act 2006."
				: "These financial statements have been prepared in accordance with Section 1A of FRS 102 The Financial Reporting Standard applicable in the UK and Republic of Ireland and the Companies Act 2006.");
		section(
			"Statement of compliance",
			`<p>${this.nonNumeric("StatementComplianceWithApplicableReportingFramework", compliance)}</p>`,
		);
		if (notes.accountingPolicies?.length) {
			section(
				"Accounting policies",
				notes.accountingPolicies
					.map(
						(policy) =>
							`<h3>${escapeXml(policy.heading)}</h3>\n<p>${policy.concept ? this.nonNumeric(policy.concept, policy.text) : escapeXml(policy.text)}</p>`,
					)
					.join("\n"),
			);
		}
		const employees = notes.averageNumberOfEmployees;
		if (employees) {
			const prior =
				employees.prior != null && this.hasPrior
					? ` (${this.periodLabel("prior")}: ${this.employees(employees.prior, "prior")})`
					: "";
			section(
				"Employees",
				`<p>The average number of persons employed by the company during the ${periodWord(input.periods.current)} was ${this.employees(employees.current, "current")}${prior}.</p>`,
			);
		}
		for (const note of this.plan.notes) {
			const entries = this.plan.facts.filter(
				(entry) =>
					entry.placement.where === "note" &&
					entry.placement.note === note.id,
			);
			if (entries.length === 0) continue;
			section(note.title, this.noteTable(note, entries));
		}
		for (const note of notes.textNotes ?? []) {
			section(
				note.heading,
				`<p>${note.concept ? this.nonNumeric(note.concept, note.text) : escapeXml(note.text)}</p>`,
			);
		}
		if (input.dormant) {
			section(
				"Dormant company",
				`<p>The company was dormant within the meaning of section 1169 of the Companies Act 2006 throughout the ${periodWord(input.periods.current)}.</p>
<p>${notes.dormantActedAsAgent ? "The company has acted as an agent for another person during the period." : "The company has not acted as an agent for any person during the period."}</p>`,
			);
		}
		return `<div class="page">
<h1>${escapeXml(input.entity.name)}</h1>
<h2>Notes to the financial statements for the ${periodWord(input.periods.current)} ended ${escapeXml(longDate(input.periods.current.end))}</h2>
${sections.join("\n")}
</div>`;
	}

	private periodLabel(period: "current" | "prior"): string {
		const value =
			period === "current"
				? this.input.periods.current
				: this.input.periods.prior;
		return value ? longDate(value.end) : "";
	}

	private contextXml(context: Context): string {
		const members = Object.keys(context.dimensions)
			.map(
				(dimension) =>
					[
						this.qname(dimension),
						this.qname(context.dimensions[dimension] ?? ""),
					] as const,
			)
			.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
			.map(
				([dimension, member]) =>
					`<xbrldi:explicitMember dimension="${dimension}">${member}</xbrldi:explicitMember>`,
			)
			.join("");
		const segment = members ? `<xbrli:segment>${members}</xbrli:segment>` : "";
		const period =
			"instant" in context.period
				? `<xbrli:instant>${context.period.instant}</xbrli:instant>`
				: `<xbrli:startDate>${context.period.start}</xbrli:startDate><xbrli:endDate>${context.period.end}</xbrli:endDate>`;
		return `<xbrli:context id="${context.id}"><xbrli:entity><xbrli:identifier scheme="${COMPANIES_HOUSE_SCHEME}">${escapeXml(this.input.entity.companyNumber)}</xbrli:identifier>${segment}</xbrli:entity><xbrli:period>${period}</xbrli:period></xbrli:context>`;
	}

	render(): string {
		this.hiddenFacts();
		const pages = [this.coverPage()];
		if (this.plan.profitAndLoss)
			pages.push(this.profitAndLossPage(this.plan.profitAndLoss));
		pages.push(this.balanceSheetPage(), this.notesPage());

		const units = [...this.units]
			.sort()
			.map((unit) =>
				unit === "pure"
					? `<xbrli:unit id="pure"><xbrli:measure>xbrli:pure</xbrli:measure></xbrli:unit>`
					: `<xbrli:unit id="${unit}"><xbrli:measure>iso4217:${unit}</xbrli:measure></xbrli:unit>`,
			)
			.join("\n");
		const contexts = [...this.contexts.values()]
			.map((context) => this.contextXml(context))
			.join("\n");
		const frc = [...this.plan.taxonomy.namespaces()]
			.map(([uri, prefix]) => ` xmlns:${prefix}="${uri}"`)
			.join("");
		const fixed = Object.entries(NS)
			.filter(([prefix]) => prefix !== "xhtml")
			.map(([prefix, uri]) => ` xmlns:${prefix}="${uri}"`)
			.join("");
		const title = `${this.input.entity.name}: annual accounts for the ${periodWord(this.input.periods.current)} ended ${longDate(this.input.periods.current.end)}`;
		// Companies House accounts TIS v6.3: the XML declaration comes first,
		// with nothing before it. HMRC's style guide: no DOCTYPE.
		return `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="${NS.xhtml}"${fixed}${frc} xml:lang="en">
<head>
<meta http-equiv="Content-Type" content="text/html; charset=UTF-8"/>
<title>${escapeXml(title)}</title>
<style type="text/css">${CSS}</style>
</head>
<body>
<div style="display:none">
<ix:header>
<ix:hidden>
${this.hidden.join("\n")}
</ix:hidden>
<ix:references>
<link:schemaRef xlink:type="simple" xlink:href="${this.plan.taxonomy.entryPoint}"/>
</ix:references>
<ix:resources>
${contexts}
${units}
</ix:resources>
</ix:header>
</div>
${pages.join("\n")}
</body>
</html>
`;
	}
}

/**
 * Render the accounts as an inline XBRL 1.1 XHTML document on the FRC
 * taxonomy. Throws `UkAccountsRefusedError` when validation finds an error.
 */
export function renderAccountsIxbrl(input: UkAccountsInput): string {
	const plan = planAccounts(input);
	const errors = plan.findings.filter((finding) => finding.severity === "error");
	if (errors.length > 0 || !("taxonomy" in plan))
		throw new UkAccountsRefusedError(plan.findings);
	return new Renderer(plan).render();
}
