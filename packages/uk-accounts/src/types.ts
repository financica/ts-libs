import type { FrcTaxonomyYear } from "./taxonomy.js";

/**
 * One tagged figure. Other agents produce these from the books; this
 * package decides where each one appears.
 */
export type UkFact = {
	/** FRC local name, e.g. "TurnoverRevenue", "Creditors" (core, or directors' report for advances to directors). */
	concept: string;
	/** Explicit dimension local name to member local name, e.g. { MaturitiesOrExpirationPeriodsDimension: "WithinOneYear" }. */
	dimensions?: Record<string, string>;
	/** Instant or duration follows the concept's period type. */
	period: "current" | "prior";
	/** Integer pence, the value as tagged (sign attribute applied): a net liability is negative. */
	value: number;
};

/**
 * - `FRS105`: micro-entity accounts (Companies Act 2006 s384A; FRS 105; the
 *   micro-entity formats of Schedule 1 to SI 2008/409).
 * - `FRS102-1A`: small company accounts (FRS 102 Section 1A; balance sheet
 *   format 1 and profit and loss format 1 or 2 of Schedule 1 to SI 2008/409).
 */
export type UkFramework = "FRS105" | "FRS102-1A";

/** ISO 8601 calendar date, `YYYY-MM-DD`. */
export type IsoDate = string;

export interface UkPeriod {
	start: IsoDate;
	end: IsoDate;
}

export interface UkAddress {
	line1: string;
	line2?: string | null | undefined;
	line3?: string | null | undefined;
	town?: string | null | undefined;
	county?: string | null | undefined;
	postcode?: string | null | undefined;
}

export interface UkEntity {
	name: string;
	/** Companies House registered number, eight characters: `01234567`, `SC123456`, `NI123456`, ... */
	companyNumber: string;
	registeredOffice?: UkAddress | null | undefined;
	/** A `CountriesRegionsDimension` member: `EnglandWales`, `Scotland`, `NorthernIreland`, `Wales`, `England`. */
	countryOfIncorporation?: string | null | undefined;
	/**
	 * Mandatory for HMRC (joint filing validation check 3312); when absent the
	 * document carries "No description of principal activity", as v4.4a allows.
	 */
	principalActivity?: string | null | undefined;
	/** A `LegalFormEntityDimension` member. Default `PrivateLimitedCompanyLtd`; LLPs are out of scope. */
	legalForm?: string | null | undefined;
	/** Directors in office, in the order they are numbered (Director1, Director2, ...). */
	directors: string[];
	/** The director who signs the balance sheet (s414(2)); one of `directors`. */
	signingDirector: string;
	/** Date the board approved the accounts (s414(1)). */
	approvalDate: IsoDate;
}

/**
 * The statements the directors make on the balance sheet. The package writes
 * the wording; each flag says the directors make that statement. Audited
 * accounts are out of scope, so the audit-exemption statements are required.
 */
export interface UkStatements {
	/** `s477` small companies exemption, or `s480` dormant companies exemption (dormant accounts only). */
	auditExemption: "s477" | "s480";
	/** s475(3)(a): the members have not required an audit under s476. */
	membersHaveNotRequiredAudit: boolean;
	/** s475(3)(b): the directors acknowledge their responsibilities. */
	directorsAcknowledgeResponsibilities: boolean;
	/** s414(3): prepared under the micro-entity provisions (FRS105) or the small companies regime (FRS102-1A). */
	preparedUnderSmallCompaniesRegime: boolean;
	/**
	 * Whether the profit and loss account is delivered. `false` produces
	 * filleted accounts with the s444(5A) statement; P&L facts are then refused.
	 * HMRC needs the accounts prepared for the members, P&L included.
	 */
	profitAndLossFiled: boolean;
}

export interface UkNoteText {
	heading: string;
	text: string;
	/** A string item of the taxonomy that tags the text, e.g. "RevenueRecognitionPolicy". */
	concept?: string | null | undefined;
}

export interface UkNotes {
	/** s411: required except for a dormant company that has never traded (accounts TIS v6.3). */
	averageNumberOfEmployees?:
		| { current: number; prior?: number | null | undefined }
		| null
		| undefined;
	/** FRS 102 1A: tagged `StatementComplianceWithApplicableReportingFramework`. A default is written when absent. */
	complianceStatement?: string | null | undefined;
	/** Accounting policies (SI 2008/409 Sch 1 para 44); required for FRS102-1A. */
	accountingPolicies?: UkNoteText[] | null | undefined;
	/** Further narrative notes, e.g. commitments, guarantees and contingencies (Sch 1 para 57), advances to directors (s413). */
	textNotes?: UkNoteText[] | null | undefined;
	/** A dormant company that acted as an agent for any person must say so (accounts TIS v6.3, dormant accounts rules). */
	dormantActedAsAgent?: boolean | null | undefined;
}

export interface UkAccountsInput {
	framework: UkFramework;
	taxonomyYear: FrcTaxonomyYear;
	entity: UkEntity;
	periods: { current: UkPeriod; prior?: UkPeriod | null | undefined };
	/** ISO 4217 code; default GBP. */
	currency?: string | null | undefined;
	/** Present when the company was dormant (s1169) throughout the period. */
	dormant?: { neverTraded: boolean } | null | undefined;
	statements: UkStatements;
	notes?: UkNotes | null | undefined;
	facts: UkFact[];
	/** Tagged as NameProductionSoftware / VersionProductionSoftware. */
	software?: { name: string; version?: string | null | undefined } | null | undefined;
}

export type UkFindingCode =
	| "input_invalid"
	| "out_of_scope"
	| "taxonomy_year_unsupported"
	| "concept_unknown"
	| "concept_not_monetary"
	| "concept_not_in_layout"
	| "dimension_invalid"
	| "dimension_default_member"
	| "fact_conflict"
	| "fact_duplicate"
	| "line_tagged_twice"
	| "value_not_integer"
	| "prior_period_missing"
	| "subtotal_mismatch"
	| "subtotal_missing"
	| "required_fact_missing"
	| "statement_missing"
	| "profit_and_loss_not_filed"
	| "profit_and_loss_missing"
	| "employees_missing"
	| "accounting_policies_missing"
	| "director_invalid"
	| "dormant_invalid"
	| "note_concept_invalid";

export interface UkAccountsFinding {
	severity: "error" | "warning";
	code: UkFindingCode;
	message: string;
	concept?: string;
	period?: "current" | "prior";
	dimensions?: Record<string, string>;
	/** The law, standard or specification the finding applies. */
	source?: string;
}
