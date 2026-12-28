/**
 * The checks HMRC's CT online service runs on a computation that can be run
 * locally, without the taxonomy: on the document model, before rendering.
 *
 * Rule numbers are those of "CT online valid rules" v1.17a and "Joint filing
 * common validation checks" v4.4a. Taxonomy validation proper (XBRL 2.1,
 * dimensions, the mandatory items linkbase) needs Arelle and the ct-comp
 * package; see scripts/arelle-ct-comp.sh.
 */
import { contextId, documentFacts } from "./model.js";
import type { ComputationsDocument, Fact } from "./model.js";
import { CONCEPTS } from "./taxonomy.js";
import type { ConceptName } from "./taxonomy.js";

export interface ComputationsFinding {
	/** HMRC's error code where one applies, otherwise a local check name. */
	code:
		| "1607"
		| "3312"
		| "3314"
		| "3320"
		| "period-type"
		| "tax-reference"
		| "empty-string"
		| "amount";
	concept?: ConceptName;
	/** Machine-readable specifics, never prose. */
	detail?: Readonly<Record<string, string | number>>;
}

/**
 * Concepts every computation tags: the items HMRC's own CT computation sample
 * (iXBRL-sample-ct-comp-2024.xhtml in the CT2024 package) carries, which the
 * ct-comp mandatory items definition linkbase lists.
 */
export const MANDATORY_CONCEPTS: readonly ConceptName[] = [
	"CompanyName",
	"TaxReference",
	"PeriodOfAccountStartDate",
	"PeriodOfAccountEndDate",
	"StartOfPeriodCoveredByReturn",
	"EndOfPeriodCoveredByReturn",
	"CompanyIsAPartnerInAFirm",
];

/**
 * The earliest accounting period start ct-comp 2025 is accepted for ("Taxonomies
 * accepted by HMRC", section 1.1, updated 17 April 2026). Rule 3320 rejects a
 * computation whose period falls outside its taxonomy's dates.
 */
const CT_COMP_2025_EARLIEST_START = "2015-04-01";

/**
 * Validates a computation, and when the CT600 it will travel with is given,
 * the cross-document match of rule 1607: the UTR equals the CT600 Reference
 * (box 3) and EndOfPeriodCoveredByReturn equals PeriodCovered/To (box 35).
 */
export function validateComputationsDocument(
	doc: ComputationsDocument,
	ct600?: { utr: string; periodEnd: string } | null,
): ComputationsFinding[] {
	const findings: ComputationsFinding[] = [];
	const facts = documentFacts(doc);
	const byConcept = new Map<ConceptName, Fact[]>();
	for (const fact of facts)
		byConcept.set(fact.concept, [...(byConcept.get(fact.concept) ?? []), fact]);

	for (const concept of MANDATORY_CONCEPTS) {
		if (!byConcept.has(concept)) findings.push({ code: "3312", concept });
	}

	// 3314: inconsistent duplicates (same concept and context, different values).
	const seen = new Map<string, string>();
	for (const fact of facts) {
		const key = `${fact.concept}|${contextId(fact.context)}|${fact.context.participator ?? ""}`;
		const value = JSON.stringify(fact.value);
		const previous = seen.get(key);
		if (previous !== undefined && previous !== value)
			findings.push({ code: "3314", concept: fact.concept });
		seen.set(key, value);
	}

	for (const fact of facts) {
		const definition = CONCEPTS[fact.concept];
		const instant = fact.context.time !== "duration";
		if ((definition.periodType === "instant") !== instant) {
			findings.push({ code: "period-type", concept: fact.concept });
		}
		if (fact.value.kind === "string" && fact.value.text.trim() === "") {
			findings.push({ code: "empty-string", concept: fact.concept });
		}
		if (fact.value.kind === "monetary" && !Number.isSafeInteger(fact.value.pence)) {
			findings.push({ code: "amount", concept: fact.concept });
		}
	}

	const text = (concept: ConceptName): string | undefined => {
		const value = byConcept.get(concept)?.[0]?.value;
		return value?.kind === "string" ? value.text : undefined;
	};
	const date = (concept: ConceptName): string | undefined => {
		const value = byConcept.get(concept)?.[0]?.value;
		return value?.kind === "date" ? value.date : undefined;
	};
	const utr = text("TaxReference");
	if (utr !== undefined && !/^[0-9]{10}$/.test(utr))
		findings.push({ code: "tax-reference", concept: "TaxReference" });

	const start = date("StartOfPeriodCoveredByReturn");
	if (start !== undefined && start < CT_COMP_2025_EARLIEST_START) {
		findings.push({
			code: "3320",
			concept: "StartOfPeriodCoveredByReturn",
			detail: { start },
		});
	}

	if (ct600) {
		if (utr !== ct600.utr) findings.push({ code: "1607", concept: "TaxReference" });
		const end = date("EndOfPeriodCoveredByReturn");
		if (end !== ct600.periodEnd)
			findings.push({ code: "1607", concept: "EndOfPeriodCoveredByReturn" });
	}
	return findings;
}
