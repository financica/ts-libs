/**
 * The shape of `src/generated/frc-<year>.ts`, written by
 * `scripts/generate-taxonomy.py` from an FRC taxonomy package. Compact on
 * purpose: one suite is some 7,400 concepts.
 */
export interface TaxonomyData {
	year: number;
	/** The FRS 102 entry point the instance's `schemaRef` names. */
	entryPoint: string;
	/** Namespace URIs; a concept entry refers to one by index. */
	namespaces: string[];
	/**
	 * Every item concept of the core, business, directors' report, countries
	 * and currencies schemas of the FRS 102 entry point, by local name:
	 *
	 * - `[ns, "dimension", defaultMember]` (`""` when the dimension has no default)
	 * - `[ns, "member", englishLabel]`
	 * - `[ns, itemType, "i" | "d", balance "D" | "C" | "", hypercubeIds]`
	 */
	concepts: Record<string, ConceptEntry>;
	/** A hypercube: its dimensions, each with the member set it allows (`-1` for a typed dimension). */
	hypercubes: [string, number][][];
	/** Usable members of an explicit dimension in one hypercube. */
	memberSets: string[][];
}

export type ConceptEntry =
	| [number, "dimension", string]
	| [number, "member", string]
	| [number, string, "i" | "d", "D" | "C" | "", number[]];
