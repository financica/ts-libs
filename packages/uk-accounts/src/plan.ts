import {
	FORMAT_1_ONLY,
	FORMAT_2_ONLY,
	NOTE_FAMILIES,
	balanceSheetLayout,
	isLine,
	isMemberLines,
	profitAndLossLayout,
	type Line,
	type MemberLines,
	type NoteFamily,
	type ProfitAndLossFormat,
	type StatementLayout,
	type SumRule,
} from "./layout.js";
import { frcTaxonomy, isFrcTaxonomyYear, type FrcTaxonomy } from "./taxonomy.js";
import type { UkAccountsFinding, UkAccountsInput, UkFact } from "./types.js";

/** Where one fact is shown. */
export type Placement =
	| { where: "line"; statement: StatementLayout["id"]; key: string }
	| {
			where: "memberLine";
			statement: StatementLayout["id"];
			key: string;
			member: string;
	  }
	| { where: "note"; note: string };

export interface PlacedFact {
	fact: UkFact;
	dimensions: Record<string, string>;
	placement: Placement;
}

export interface AccountsPlan {
	input: UkAccountsInput;
	taxonomy: FrcTaxonomy;
	balanceSheet: StatementLayout;
	profitAndLoss: StatementLayout | undefined;
	profitAndLossFormat: ProfitAndLossFormat | undefined;
	notes: NoteFamily[];
	facts: PlacedFact[];
	findings: UkAccountsFinding[];
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** England and Wales numbers are eight digits; other registers prefix two letters (SC, NI, OC, ...). */
const COMPANY_NUMBER = /^(?:\d{8}|[A-Z]{2}\d{6})$/;

function isDate(value: unknown): value is string {
	if (typeof value !== "string" || !DATE.test(value)) return false;
	const date = new Date(`${value}T00:00:00Z`);
	return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function addMonths(date: string, months: number): string {
	const d = new Date(`${date}T00:00:00Z`);
	d.setUTCMonth(d.getUTCMonth() + months);
	return d.toISOString().slice(0, 10);
}

export function dimensionKey(dimensions: Readonly<Record<string, string>>): string {
	return Object.keys(dimensions)
		.sort()
		.map((dimension) => `${dimension}=${dimensions[dimension]}`)
		.join(",");
}

export function factKey(
	concept: string,
	dimensions: Readonly<Record<string, string>>,
	period: string,
) {
	return `${concept}|${dimensionKey(dimensions)}|${period}`;
}

const sameDimensions = (
	a: Readonly<Record<string, string>>,
	b: Readonly<Record<string, string>>,
) => dimensionKey(a) === dimensionKey(b);

function findLine(
	layout: StatementLayout,
	concept: string,
	dimensions: Record<string, string>,
) {
	for (const row of layout.rows) {
		if (isLine(row)) {
			if (
				row.tags.some(
					(tag) =>
						tag.concept === concept &&
						sameDimensions(tag.dimensions ?? {}, dimensions),
				)
			) {
				return { line: row };
			}
		} else if (isMemberLines(row) && row.concept === concept) {
			const keys = Object.keys(dimensions);
			const member = dimensions[row.dimension];
			if (
				keys.length === 1 &&
				member !== undefined &&
				row.members.includes(member)
			) {
				return { memberLines: row, member };
			}
		}
	}
	return undefined;
}

function findNote(
	notes: NoteFamily[],
	concept: string,
	dimensions: Record<string, string>,
) {
	return notes.find(
		(note) =>
			note.concepts.some(([name]) => name === concept) &&
			Object.keys(dimensions).every((dimension) => note.axes.includes(dimension)),
	);
}

/** The small-company P&L format the facts use; the facts decide, a mix is refused. */
function detectFormat(facts: UkFact[]): ProfitAndLossFormat | "mixed" {
	const one = facts.some((fact) => FORMAT_1_ONLY.includes(fact.concept));
	const two = facts.some((fact) => FORMAT_2_ONLY.includes(fact.concept));
	if (one && two) return "mixed";
	return two ? "format2" : "format1";
}

/**
 * Check the input and decide where every fact goes. Shared by validation and
 * rendering, so that what validates is exactly what renders.
 */
export function planAccounts(
	input: UkAccountsInput,
): AccountsPlan | { findings: UkAccountsFinding[] } {
	const findings: UkAccountsFinding[] = [];
	const error = (finding: Omit<UkAccountsFinding, "severity">) =>
		findings.push({ severity: "error", ...finding });
	const warning = (finding: Omit<UkAccountsFinding, "severity">) =>
		findings.push({ severity: "warning", ...finding });

	if (!isFrcTaxonomyYear(input.taxonomyYear)) {
		error({
			code: "taxonomy_year_unsupported",
			message: `FRC taxonomy ${String(input.taxonomyYear)} is not supported; use 2025 or 2026, the suites Companies House and HMRC both accept.`,
			source: "Companies House accounts TIS v6.3, Taxonomies; HMRC, Taxonomies accepted by HMRC",
		});
		return { findings };
	}
	if (input.framework !== "FRS105" && input.framework !== "FRS102-1A") {
		error({
			code: "input_invalid",
			message: `Unknown framework ${String(input.framework)}.`,
		});
		return { findings };
	}
	const taxonomy = frcTaxonomy(input.taxonomyYear);
	checkEntity(input, taxonomy, error);
	const { current, prior } = input.periods;
	if (
		!isDate(current?.start) ||
		!isDate(current?.end) ||
		current.start > current.end
	) {
		error({
			code: "input_invalid",
			message: "The current period needs ISO start and end dates, start first.",
		});
		return { findings };
	}
	// A period is at most 18 months (Companies Act 2006 s390(2), s392(5)).
	if (current.end > addMonths(current.start, 18)) {
		error({
			code: "input_invalid",
			message: "The current period is longer than 18 months.",
			source: "Companies Act 2006 s390(2), s392(5)",
		});
	}
	if (prior) {
		if (
			!isDate(prior.start) ||
			!isDate(prior.end) ||
			prior.start > prior.end ||
			prior.end >= current.start
		) {
			error({
				code: "input_invalid",
				message:
					"The prior period needs ISO start and end dates and must end before the current period starts.",
			});
		}
	}
	if (input.currency != null && !/^[A-Z]{3}$/.test(input.currency)) {
		error({
			code: "input_invalid",
			message: `Currency ${input.currency} is not an ISO 4217 code.`,
		});
	}

	// Statements and the shape of the accounts.
	const dormant = input.dormant != null;
	const { statements } = input;
	const profitAndLossFiled = statements.profitAndLossFiled;
	if (dormant && statements.auditExemption !== "s480") {
		error({
			code: "dormant_invalid",
			message: "Dormant accounts claim the section 480 audit exemption.",
			source: "Companies Act 2006 s480; Companies House accounts TIS v6.3, FRS unaudited dormant accounts",
		});
	}
	if (!dormant && statements.auditExemption !== "s477") {
		error({
			code: "dormant_invalid",
			message:
				"The section 480 exemption is for dormant companies; set `dormant` or claim section 477.",
			source: "Companies Act 2006 s477, s480",
		});
	}
	if (dormant && profitAndLossFiled) {
		error({
			code: "dormant_invalid",
			message:
				"A dormant company has no significant accounting transaction to report in a profit and loss account.",
			source: "Companies Act 2006 s1169",
		});
	}
	for (const [flag, what, source] of [
		[
			statements.membersHaveNotRequiredAudit,
			"that the members have not required an audit",
			"Companies Act 2006 s475(3)(a), s476",
		],
		[
			statements.directorsAcknowledgeResponsibilities,
			"that the directors acknowledge their responsibilities",
			"Companies Act 2006 s475(3)(b)",
		],
		[
			statements.preparedUnderSmallCompaniesRegime,
			input.framework === "FRS105"
				? "that the accounts are prepared under the micro-entity provisions"
				: "that the accounts are prepared under the small companies regime",
			"Companies Act 2006 s414(3)",
		],
	] as const) {
		if (flag !== true) {
			error({
				code: "statement_missing",
				message: `Audit-exempt accounts must state ${what}; audited accounts are out of scope.`,
				source,
			});
		}
	}

	// Notes the frameworks require.
	const notes = input.notes ?? {};
	const neverTraded = input.dormant?.neverTraded === true;
	const employees = notes.averageNumberOfEmployees;
	if (!employees && !neverTraded) {
		error({
			code: "employees_missing",
			message:
				"The average number of employees is required (only a dormant company that never traded may omit it).",
			source: "Companies Act 2006 s411(1), (1A); Companies House accounts TIS v6.3, mandatory elements",
		});
	}
	if (employees) {
		for (const [period, count] of [
			["current", employees.current],
			["prior", employees.prior],
		] as const) {
			if (count == null) continue;
			if (!Number.isFinite(count) || count < 0) {
				error({
					code: "input_invalid",
					message: `The ${period} average number of employees must be a non-negative number.`,
				});
			}
			if (period === "prior" && !prior) {
				error({
					code: "prior_period_missing",
					message: "A prior-period employee count needs a prior period.",
				});
			}
		}
	}
	if (
		input.framework === "FRS102-1A" &&
		!(notes.accountingPolicies && notes.accountingPolicies.length > 0)
	) {
		error({
			code: "accounting_policies_missing",
			message: "FRS 102 Section 1A accounts disclose their accounting policies.",
			source: "SI 2008/409 Sch 1 para 44; FRS 102 para 1AC.3",
		});
	}
	for (const note of [
		...(notes.accountingPolicies ?? []),
		...(notes.textNotes ?? []),
	]) {
		if (!note.heading?.trim() || !note.text?.trim()) {
			error({
				code: "input_invalid",
				message: "A note needs a heading and a text.",
			});
		}
		if (note.concept != null) {
			const item = taxonomy.item(note.concept);
			if (
				!item ||
				item.type !== "stringItemType" ||
				item.periodType !== "duration"
			) {
				error({
					code: "note_concept_invalid",
					concept: note.concept,
					message: `${note.concept} is not a text concept of the FRC ${taxonomy.year} taxonomy.`,
				});
			} else if (taxonomy.dimensionProblem(note.concept, {})) {
				error({
					code: "note_concept_invalid",
					concept: note.concept,
					message: `${note.concept} cannot be reported without a dimension.`,
				});
			}
		}
	}
	if (notes.dormantActedAsAgent && !dormant) {
		error({
			code: "dormant_invalid",
			message: "The agency statement is for dormant companies.",
		});
	}

	// Facts.
	const { layout: balanceSheet, rules: balanceSheetRules } = balanceSheetLayout(
		input.framework,
	);
	let profitAndLossFormat: ProfitAndLossFormat | undefined;
	let profitAndLoss: StatementLayout | undefined;
	let profitAndLossRules: SumRule[] = [];
	const facts = Array.isArray(input.facts) ? input.facts : [];
	if (input.framework === "FRS105") {
		profitAndLossFormat = "micro";
	} else {
		const detected = detectFormat(facts);
		if (detected === "mixed") {
			error({
				code: "concept_not_in_layout",
				message:
					"The profit and loss facts mix format 1 (by function) and format 2 (by nature) items.",
				source: "SI 2008/409 Sch 1 para 1 and 2 (one format, used consistently)",
			});
			profitAndLossFormat = "format1";
		} else {
			profitAndLossFormat = detected;
		}
	}
	const { layout: pnlLayout, rules: pnlRules } =
		profitAndLossLayout(profitAndLossFormat);
	if (profitAndLossFiled) {
		profitAndLoss = pnlLayout;
		profitAndLossRules = pnlRules;
	}
	const noteFamilies = NOTE_FAMILIES.filter((note) =>
		note.frameworks.includes(input.framework),
	);

	const placed: PlacedFact[] = [];
	const seen = new Map<string, PlacedFact>();
	for (const fact of facts) {
		const dimensions = { ...fact.dimensions };
		const where = { concept: fact.concept, period: fact.period, dimensions };
		if (
			typeof fact.concept !== "string" ||
			(fact.period !== "current" && fact.period !== "prior")
		) {
			error({
				code: "input_invalid",
				message: "A fact needs a concept and a period of current or prior.",
				...where,
			});
			continue;
		}
		if (!Number.isSafeInteger(fact.value)) {
			error({
				code: "value_not_integer",
				message: `${fact.concept} is not an integer number of pence.`,
				...where,
			});
			continue;
		}
		const item = taxonomy.item(fact.concept);
		if (!item) {
			error({
				code: "concept_unknown",
				message: `${fact.concept} is not a concept of the FRC ${taxonomy.year} taxonomy.`,
				...where,
			});
			continue;
		}
		if (item.type !== "monetaryItemType") {
			error({
				code: "concept_not_monetary",
				message:
					fact.concept === "AverageNumberEmployeesDuringPeriod"
						? "Give the average number of employees in notes.averageNumberOfEmployees."
						: `${fact.concept} is a ${item.type}; facts carry amounts in pence only.`,
				...where,
			});
			continue;
		}
		const problem = taxonomy.dimensionProblem(fact.concept, dimensions);
		if (problem) {
			const code =
				problem.kind === "default_member"
					? "dimension_default_member"
					: "dimension_invalid";
			const detail =
				problem.kind === "default_member"
					? `${problem.member} is the default of ${problem.dimension} and is never reported`
					: problem.kind === "unknown_dimension"
						? `${problem.dimension} is not a dimension of the taxonomy`
						: problem.kind === "unknown_member"
							? `${problem.member} is not a member ${fact.concept} may take on ${problem.dimension}`
							: `no hypercube of ${fact.concept} admits ${dimensionKey(dimensions) || "the absence of a dimension"}`;
			error({
				code,
				message: `${fact.concept} [${dimensionKey(dimensions)}]: ${detail} in the FRC ${taxonomy.year} taxonomy.`,
				source: "XBRL Dimensions 1.0; Companies House accounts TIS v6.3 (default members are not reported)",
				...where,
			});
			continue;
		}
		if (fact.period === "prior" && !prior) {
			error({
				code: "prior_period_missing",
				message: `${fact.concept} is for a prior period the input does not give.`,
				...where,
			});
			continue;
		}
		let placement: Placement | undefined;
		const bs = findLine(balanceSheet, fact.concept, dimensions);
		const pnl = findLine(pnlLayout, fact.concept, dimensions);
		if (bs?.line)
			placement = { where: "line", statement: "balanceSheet", key: bs.line.key };
		else if (bs?.memberLines)
			placement = {
				where: "memberLine",
				statement: "balanceSheet",
				key: bs.memberLines.key,
				member: bs.member,
			};
		else if (pnl?.line && profitAndLossFiled)
			placement = {
				where: "line",
				statement: "profitAndLoss",
				key: pnl.line.key,
			};
		else {
			const note = findNote(noteFamilies, fact.concept, dimensions);
			if (note) placement = { where: "note", note: note.id };
		}
		if (!placement) {
			if (pnl?.line && !profitAndLossFiled) {
				error({
					code: "profit_and_loss_not_filed",
					message: `${fact.concept} belongs to the profit and loss account, which these accounts do not deliver.`,
					source: "Companies Act 2006 s444(1), (5A)",
					...where,
				});
			} else {
				error({
					code: "concept_not_in_layout",
					message: `${fact.concept}${Object.keys(dimensions).length ? ` [${dimensionKey(dimensions)}]` : ""} has no place in ${input.framework} accounts as this package lays them out.`,
					...where,
				});
			}
			continue;
		}
		const key = factKey(fact.concept, dimensions, fact.period);
		const before = seen.get(key);
		if (before) {
			if (before.fact.value !== fact.value) {
				error({
					code: "fact_conflict",
					message: `${fact.concept} is given twice for the ${fact.period} period with different values.`,
					source: "HMRC joint filing validation checks v4.4a, check 3314",
					...where,
				});
			} else {
				warning({
					code: "fact_duplicate",
					message: `${fact.concept} is given twice; it is tagged once.`,
					...where,
				});
			}
			continue;
		}
		const entry: PlacedFact = { fact, dimensions, placement };
		seen.set(key, entry);
		placed.push(entry);
	}

	// One figure per statement line and period.
	const lineValues = new Map<string, PlacedFact>();
	for (const entry of placed) {
		const { placement } = entry;
		if (placement.where === "note") continue;
		const slot =
			placement.where === "line"
				? `${placement.statement}|${placement.key}|${entry.fact.period}`
				: `${placement.statement}|${placement.key}|${placement.member}|${entry.fact.period}`;
		const other = lineValues.get(slot);
		if (other) {
			error({
				code: "line_tagged_twice",
				message: `${entry.fact.concept} [${dimensionKey(entry.dimensions)}] and [${dimensionKey(other.dimensions)}] both fill one line; give one.`,
				concept: entry.fact.concept,
				period: entry.fact.period,
			});
			continue;
		}
		lineValues.set(slot, entry);
	}

	const periods = prior ? (["current", "prior"] as const) : (["current"] as const);
	const statementsToCheck: [StatementLayout, SumRule[]][] = [
		[balanceSheet, balanceSheetRules],
	];
	if (profitAndLoss) statementsToCheck.push([profitAndLoss, profitAndLossRules]);
	for (const [layout, rules] of statementsToCheck) {
		for (const period of periods) {
			checkRules(layout, rules, period, lineValues, error);
			checkMemberSubtotals(layout, period, lineValues, error);
		}
	}

	// Figures the accounts cannot do without.
	const required: [StatementLayout, string, string][] = [
		[balanceSheet, "netAssets", "NetAssetsLiabilities"],
		[balanceSheet, "equity", "Equity"],
	];
	if (profitAndLoss) required.push([profitAndLoss, "profit", "ProfitLoss"]);
	for (const [layout, key, concept] of required) {
		const rules = layout === balanceSheet ? balanceSheetRules : profitAndLossRules;
		for (const period of periods) {
			// An item with no amount in either year is not shown (SI 2008/409
			// Sch 1 para 5): a total its own items give as nil may be absent.
			const nil = periods.every(
				(year) => lineValue(layout, rules, key, year, lineValues) === 0,
			);
			if (!lineValues.has(`${layout.id}|${key}|${period}`) && !nil) {
				error({
					code:
						key === "profit"
							? "profit_and_loss_missing"
							: "required_fact_missing",
					concept,
					period,
					message: `${concept} for the ${period} period is missing.`,
					source: "SI 2008/409 Sch 1 formats",
				});
			}
		}
	}

	return {
		input,
		taxonomy,
		balanceSheet,
		profitAndLoss,
		profitAndLossFormat: profitAndLoss ? profitAndLossFormat : undefined,
		notes: noteFamilies,
		facts: placed,
		findings,
	};
}

function checkEntity(
	input: UkAccountsInput,
	taxonomy: FrcTaxonomy,
	error: (finding: Omit<UkAccountsFinding, "severity">) => void,
) {
	const { entity } = input;
	if (!entity || typeof entity.name !== "string" || !entity.name.trim()) {
		error({
			code: "input_invalid",
			message: "The company name is required.",
			source: "Companies House accounts TIS v6.3",
		});
		return;
	}
	if (
		typeof entity.companyNumber !== "string" ||
		!COMPANY_NUMBER.test(entity.companyNumber)
	) {
		error({
			code: "input_invalid",
			message: `Company number ${String(entity.companyNumber)} is not eight characters (eight digits, or two letters and six digits).`,
			source: "HMRC joint filing validation checks v4.4a, checks 3312 and 3316",
		});
	}
	if (!isDate(entity.approvalDate)) {
		error({
			code: "input_invalid",
			message: "The approval date must be an ISO date.",
		});
	} else if (
		isDate(input.periods?.current?.end) &&
		entity.approvalDate < input.periods.current.end
	) {
		error({
			code: "input_invalid",
			message:
				"The board cannot approve the accounts before the balance sheet date.",
			source: "Companies Act 2006 s414(1)",
		});
	}
	const directors = Array.isArray(entity.directors) ? entity.directors : [];
	if (
		directors.length === 0 ||
		directors.some((name) => typeof name !== "string" || !name.trim())
	) {
		error({ code: "director_invalid", message: "List the directors by name." });
	}
	const officers = taxonomy
		.membersFor("NameEntityOfficer", "EntityOfficersDimension")
		.filter((member) => /^Director\d+$/.test(member));
	if (directors.length > officers.length) {
		error({
			code: "director_invalid",
			message: `The taxonomy numbers at most ${officers.length} directors.`,
		});
	}
	if (new Set(directors).size !== directors.length) {
		error({
			code: "director_invalid",
			message: "Two directors have the same name.",
		});
	}
	if (!directors.includes(entity.signingDirector)) {
		error({
			code: "director_invalid",
			message: "The signing director must be one of the directors.",
			source: "Companies Act 2006 s414(1), s444(6)",
		});
	}
	if (entity.countryOfIncorporation != null) {
		const members = taxonomy.membersFor(
			"CountryFormationOrIncorporation",
			"CountriesRegionsDimension",
		);
		if (!members.includes(entity.countryOfIncorporation)) {
			error({
				code: "input_invalid",
				message: `${entity.countryOfIncorporation} is not a CountriesRegionsDimension member.`,
			});
		}
	}
	const legalForm = entity.legalForm ?? "PrivateLimitedCompanyLtd";
	if (legalForm === "LimitedLiabilityPartnershipLLP") {
		error({
			code: "out_of_scope",
			message: "LLP accounts are out of scope.",
			source: "Limited Liability Partnerships (Accounts and Audit) (Application of Companies Act 2006) Regulations 2008 (SI 2008/1911)",
		});
	} else if (
		!taxonomy
			.membersFor("LegalFormEntity", "LegalFormEntityDimension")
			.includes(legalForm)
	) {
		error({
			code: "input_invalid",
			message: `${legalForm} is not a LegalFormEntityDimension member.`,
		});
	}
	if (entity.registeredOffice != null && !entity.registeredOffice.line1?.trim()) {
		error({
			code: "input_invalid",
			message: "A registered office address needs its first line.",
		});
	}
}

/**
 * The value of a line for one period: the fact when given, else the sum of
 * the rule that defines it when any of its items is available. Returns
 * undefined when neither.
 */
function lineValue(
	layout: StatementLayout,
	rules: SumRule[],
	key: string,
	period: "current" | "prior",
	values: Map<string, PlacedFact>,
	depth = 0,
): number | undefined {
	const given = values.get(`${layout.id}|${key}|${period}`);
	if (given) return given.fact.value;
	const group = layout.rows.find(
		(row): row is MemberLines => isMemberLines(row) && row.key === key,
	);
	if (group) return groupTotal(layout, group, period, values);
	if (depth > 10) return undefined;
	const rule = rules.find(
		(candidate) =>
			candidate.total === key &&
			candidate.plus.length + candidate.minus.length > 1,
	);
	if (!rule) return undefined;
	return ruleSum(layout, rules, rule, period, values, depth + 1);
}

/** Members whose value another given member (a subtotal) already counts. */
function coveredMembers(present: ReadonlySet<string>, group: MemberLines): Set<string> {
	const covered = new Set<string>();
	const cover = (member: string) => {
		for (const component of group.subtotals?.[member]?.members ?? []) {
			if (covered.has(component)) continue;
			covered.add(component);
			cover(component);
		}
	};
	for (const member of present) cover(member);
	return covered;
}

function groupTotal(
	layout: StatementLayout,
	group: MemberLines,
	period: "current" | "prior",
	values: Map<string, PlacedFact>,
): number | undefined {
	const given = new Map<string, number>();
	for (const member of group.members) {
		const entry = values.get(`${layout.id}|${group.key}|${member}|${period}`);
		if (entry) given.set(member, entry.fact.value);
	}
	const covered = coveredMembers(new Set(given.keys()), group);
	let total: number | undefined;
	for (const [member, value] of given) {
		if (!covered.has(member)) total = (total ?? 0) + value;
	}
	return total;
}

function ruleSum(
	layout: StatementLayout,
	rules: SumRule[],
	rule: SumRule,
	period: "current" | "prior",
	values: Map<string, PlacedFact>,
	depth: number,
): number | undefined {
	let sum: number | undefined;
	for (const [keys, sign] of [
		[rule.plus, 1],
		[rule.minus, -1],
	] as const) {
		for (const key of keys) {
			const value = lineValue(layout, rules, key, period, values, depth);
			if (value !== undefined) sum = (sum ?? 0) + sign * value;
		}
	}
	return sum;
}

/** A subtotal member given with any of its components equals their sum. */
function checkMemberSubtotals(
	layout: StatementLayout,
	period: "current" | "prior",
	values: Map<string, PlacedFact>,
	error: (finding: Omit<UkAccountsFinding, "severity">) => void,
) {
	for (const group of layout.rows.filter(isMemberLines)) {
		const valueOf = (member: string) =>
			values.get(`${layout.id}|${group.key}|${member}|${period}`)?.fact.value;
		const totalOf = (member: string): number | undefined => {
			const given = valueOf(member);
			if (given !== undefined) return given;
			let sum: number | undefined;
			for (const component of group.subtotals?.[member]?.members ?? []) {
				const value = totalOf(component);
				if (value !== undefined) sum = (sum ?? 0) + value;
			}
			return sum;
		};
		for (const [member, { members, source }] of Object.entries(
			group.subtotals ?? {},
		)) {
			const total = valueOf(member);
			if (total === undefined) continue;
			// Components another given component already counts are skipped.
			const present = members.filter(
				(component) => totalOf(component) !== undefined,
			);
			const covered = coveredMembers(new Set(present), group);
			let sum: number | undefined;
			for (const component of present) {
				if (covered.has(component)) continue;
				sum = (sum ?? 0) + (totalOf(component) ?? 0);
			}
			if (sum === undefined || sum === total) continue;
			error({
				code: "subtotal_mismatch",
				concept: group.concept,
				period,
				dimensions: { [group.dimension]: member },
				message: `${group.concept} [${group.dimension}=${member}] is ${total} pence for the ${period} period, but its components ${present.join(", ")} give ${sum}.`,
				source,
			});
		}
	}
}

function checkRules(
	layout: StatementLayout,
	rules: SumRule[],
	period: "current" | "prior",
	values: Map<string, PlacedFact>,
	error: (finding: Omit<UkAccountsFinding, "severity">) => void,
) {
	const keys = new Set(layout.rows.flatMap((row) => ("key" in row ? [row.key] : [])));
	for (const rule of rules) {
		if (![rule.total, ...rule.plus, ...rule.minus].every((key) => keys.has(key)))
			continue;
		const total = values.get(`${layout.id}|${rule.total}|${period}`);
		if (!total) continue;
		// Like XBRL Calculations 1.1, a rule binds when the total and at least
		// one item are present; an absent item counts as zero.
		const sum = ruleSum(layout, rules, rule, period, values, 0);
		if (sum === undefined || sum === total.fact.value) continue;
		const line = layout.rows.find(
			(row): row is Line => isLine(row) && row.key === rule.total,
		);
		const terms = [
			...rule.plus.map((key) => `+ ${key}`),
			...rule.minus.map((key) => `- ${key}`),
		].join(" ");
		error({
			code: "subtotal_mismatch",
			concept: total.fact.concept,
			period,
			dimensions: total.dimensions,
			message: `${line?.label ?? rule.total} (${total.fact.concept}) is ${total.fact.value} pence for the ${period} period, but ${terms} gives ${sum}.`,
			source: rule.source,
		});
	}
}
