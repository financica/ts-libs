import frc2025 from "./generated/frc-2025.js";
import frc2026 from "./generated/frc-2026.js";
import type { ConceptEntry, TaxonomyData } from "./taxonomy-data.js";

/**
 * The FRC suites this package renders against. Both Companies House and HMRC
 * accept them (see README "Taxonomies"); the 2027 suite published in
 * November 2026 is not yet accepted by either and is not offered.
 */
export const FRC_TAXONOMY_YEARS = [2025, 2026] as const;
export type FrcTaxonomyYear = (typeof FRC_TAXONOMY_YEARS)[number];

const DATA: Record<FrcTaxonomyYear, TaxonomyData> = {
	2025: frc2025,
	2026: frc2026,
};

export interface ItemConcept {
	name: string;
	namespace: string;
	prefix: string;
	type: string;
	periodType: "instant" | "duration";
	balance: "debit" | "credit" | undefined;
	hypercubes: number[];
}

/** Why a set of explicit dimensions cannot qualify a concept. */
export type DimensionProblem =
	| { kind: "unknown_dimension"; dimension: string }
	| { kind: "unknown_member"; dimension: string; member: string }
	| { kind: "default_member"; dimension: string; member: string }
	| { kind: "not_in_any_hypercube" };

/** Prefix used in rendered documents for each FRC schema. */
const PREFIXES: Record<string, string> = {
	core: "core",
	business: "bus",
	direp: "direp",
	countries: "countries",
	currencies: "curr",
};

function prefixFor(uri: string): string {
	const last = uri.slice(uri.lastIndexOf("/") + 1);
	const prefix = PREFIXES[last];
	if (prefix === undefined) throw new Error(`no prefix for namespace ${uri}`);
	return prefix;
}

/** Read access to one FRC suite's generated data. */
export class FrcTaxonomy {
	readonly year: FrcTaxonomyYear;
	readonly entryPoint: string;
	private readonly data: TaxonomyData;

	constructor(year: FrcTaxonomyYear) {
		this.year = year;
		this.data = DATA[year];
		this.entryPoint = this.data.entryPoint;
	}

	/** Namespace URI to prefix, for every schema the data covers. */
	namespaces(): Map<string, string> {
		return new Map(this.data.namespaces.map((uri) => [uri, prefixFor(uri)]));
	}

	private entry(name: string): ConceptEntry | undefined {
		return Object.hasOwn(this.data.concepts, name)
			? this.data.concepts[name]
			: undefined;
	}

	private namespaceOf(entry: ConceptEntry): string {
		const uri = this.data.namespaces[entry[0]];
		if (uri === undefined)
			throw new Error("generated data refers to a missing namespace");
		return uri;
	}

	/** The qualified name (`prefix:local`) of any concept, dimension or member. */
	qname(name: string): string {
		const entry = this.entry(name);
		if (!entry) throw new Error(`${name} is not in the FRC ${this.year} taxonomy`);
		return `${prefixFor(this.namespaceOf(entry))}:${name}`;
	}

	/** An item concept (not a dimension or member), or undefined. */
	item(name: string): ItemConcept | undefined {
		const entry = this.entry(name);
		if (!entry || entry[1] === "dimension" || entry[1] === "member")
			return undefined;
		const [, type, period, balance, hypercubes] = entry as [
			number,
			string,
			"i" | "d",
			"D" | "C" | "",
			number[],
		];
		const namespace = this.namespaceOf(entry);
		return {
			name,
			namespace,
			prefix: prefixFor(namespace),
			type,
			periodType: period === "i" ? "instant" : "duration",
			balance: balance === "D" ? "debit" : balance === "C" ? "credit" : undefined,
			hypercubes,
		};
	}

	isDimension(name: string): boolean {
		return this.entry(name)?.[1] === "dimension";
	}

	/** The default member of a dimension, if it has one. */
	defaultMember(dimension: string): string | undefined {
		const entry = this.entry(dimension);
		if (entry?.[1] !== "dimension") return undefined;
		return entry[2] === "" ? undefined : entry[2];
	}

	/** English standard label of a domain member, as the taxonomy gives it. */
	memberLabel(member: string): string | undefined {
		const entry = this.entry(member);
		return entry?.[1] === "member" ? entry[2] : undefined;
	}

	/** Usable members a concept may take on a dimension, across its hypercubes. */
	membersFor(concept: string, dimension: string): string[] {
		const item = this.item(concept);
		if (!item) return [];
		const out = new Set<string>();
		for (const id of item.hypercubes) {
			for (const [dim, set] of this.data.hypercubes[id] ?? []) {
				if (dim === dimension && set >= 0) {
					for (const member of this.data.memberSets[set] ?? [])
						out.add(member);
				}
			}
		}
		return [...out];
	}

	/**
	 * Whether explicit dimensions form a valid context for a concept under
	 * XBRL Dimensions 1.0: some hypercube of the concept holds every given
	 * dimension with a usable member, and every other dimension of that
	 * hypercube has a default. The FRC's hypercubes are all closed and on the
	 * segment, which the generator asserts. A default member must not be
	 * reported (Dimensions 1.0 section 3.1.4.4; Companies House accounts TIS
	 * v6.3, mandatory elements note), and a concept without a hypercube takes
	 * no dimension at all.
	 */
	dimensionProblem(
		concept: string,
		dimensions: Readonly<Record<string, string>>,
	): DimensionProblem | undefined {
		const item = this.item(concept);
		if (!item) throw new Error(`${concept} is not an item concept`);
		const given = Object.entries(dimensions);
		for (const [dimension, member] of given) {
			if (!this.isDimension(dimension))
				return { kind: "unknown_dimension", dimension };
			if (this.defaultMember(dimension) === member) {
				return { kind: "default_member", dimension, member };
			}
		}
		if (given.length === 0) {
			// No dimension: valid when the concept has no hypercube or one whose
			// dimensions all default.
			if (item.hypercubes.length === 0) return undefined;
		}
		let memberKnown = given.length === 0;
		for (const id of item.hypercubes) {
			const cube = this.data.hypercubes[id] ?? [];
			const byDimension = new Map(cube);
			const fits = given.every(([dimension, member]) => {
				const set = byDimension.get(dimension);
				if (set === undefined || set < 0) return false;
				return this.data.memberSets[set]?.includes(member) ?? false;
			});
			if (!fits) continue;
			memberKnown = true;
			const rest = cube.filter(
				([dimension]) => !Object.hasOwn(dimensions, dimension),
			);
			if (
				rest.every(([dimension]) => this.defaultMember(dimension) !== undefined)
			) {
				return undefined;
			}
		}
		if (!memberKnown) {
			for (const [dimension, member] of given) {
				if (this.membersFor(concept, dimension).length === 0) continue;
				if (!this.membersFor(concept, dimension).includes(member)) {
					return { kind: "unknown_member", dimension, member };
				}
			}
		}
		return { kind: "not_in_any_hypercube" };
	}
}

const CACHE = new Map<FrcTaxonomyYear, FrcTaxonomy>();

export function frcTaxonomy(year: FrcTaxonomyYear): FrcTaxonomy {
	let taxonomy = CACHE.get(year);
	if (!taxonomy) {
		taxonomy = new FrcTaxonomy(year);
		CACHE.set(year, taxonomy);
	}
	return taxonomy;
}

export function isFrcTaxonomyYear(year: unknown): year is FrcTaxonomyYear {
	return (FRC_TAXONOMY_YEARS as readonly unknown[]).includes(year);
}
