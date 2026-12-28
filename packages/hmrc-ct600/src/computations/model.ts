/**
 * The tax computation as a document model: tables of rows whose cells are
 * either plain text, an untagged amount, or a tagged ct-comp fact. The
 * renderer turns it into Inline XBRL; the validator checks it without
 * parsing XML.
 */
import type { IsoDate, Pence } from "../engine/types.js";
import type { ConceptName } from "./taxonomy.js";

/** Which side of a dimension a context sits on, for the loss reform split (pre or post 1 April 2017). */
export type LossReformMember = "Pre-lossReform" | "Post-lossReform";

/** A context: where a fact sits in the hypercubes and in time. */
export interface ContextKey {
	place: "info" | "company" | "trade" | "participator";
	/** `duration` covers the accounting period; `opening` is the instant before it starts; `closing` the instant it ends. */
	time: "duration" | "opening" | "closing";
	lossReform?: LossReformMember;
	/** Participator name, for the typed participator dimension. */
	participator?: string;
}

export type FactValue =
	| { kind: "monetary"; pence: Pence }
	| { kind: "string"; text: string }
	| { kind: "date"; date: IsoDate }
	| { kind: "boolean"; value: boolean }
	| { kind: "integer"; value: number }
	| { kind: "gYear"; year: number }
	/** A rate in basis points (1900 = 19%), tagged as the fraction 0.19. */
	| { kind: "rate"; basisPoints: number };

export interface Fact {
	concept: ConceptName;
	context: ContextKey;
	value: FactValue;
	/**
	 * Shown in brackets: the figure goes against the direction of its section
	 * (a deduction in an add-back list, a loss where a profit is expected).
	 * Display only; the sign of the XBRL value comes from the value itself.
	 */
	bracketed?: boolean;
}

export type Cell =
	| { kind: "text"; text: string }
	| { kind: "amount"; pence: Pence; bracketed?: boolean }
	| { kind: "rate"; basisPoints: number }
	| { kind: "fact"; fact: Fact };

export interface Row {
	label: string;
	cells: readonly Cell[];
	/** A subtotal or total line, rendered in bold. */
	total?: boolean;
}

export interface Table {
	/** Section heading, for example "Part 3 Accounting Disallowable Expenditure Addback". */
	heading: string;
	columns?: readonly string[];
	rows: readonly Row[];
	/** Start the table on a new printed page (style guide v2.2 section 3.7). */
	pageBreak?: boolean;
}

export interface ComputationsDocument {
	title: string;
	companyName: string;
	companyNumber: string;
	tradeName: string;
	period: { start: IsoDate; end: IsoDate };
	periodOfAccount: { start: IsoDate; end: IsoDate };
	/** Header facts in the hidden section (software metadata only). */
	hidden: readonly Fact[];
	/** Facts and text shown above the tables. */
	header: readonly Row[];
	tables: readonly Table[];
}

/** Every fact in the document, hidden and visible, in document order. */
export function documentFacts(doc: ComputationsDocument): Fact[] {
	const facts: Fact[] = [...doc.hidden];
	const fromRows = (rows: readonly Row[]) => {
		for (const row of rows)
			for (const cell of row.cells)
				if (cell.kind === "fact") facts.push(cell.fact);
	};
	fromRows(doc.header);
	for (const table of doc.tables) fromRows(table.rows);
	return facts;
}

/** A stable identifier for a context, also used as its XML id. */
export function contextId(key: ContextKey, participatorIndex?: number): string {
	const parts: string[] = [key.place, key.time];
	if (key.lossReform)
		parts.push(key.lossReform === "Pre-lossReform" ? "pre2017" : "post2017");
	if (key.place === "participator") parts.push(String(participatorIndex ?? 0));
	return parts.join("-");
}
