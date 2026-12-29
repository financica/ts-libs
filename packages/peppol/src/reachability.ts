import { listPeppolLookupCandidates } from "./candidates";
import { lookupPeppolDirectory } from "./directory-lookup";
import {
	buildCanonicalParticipantId,
	lookupPeppolParticipant,
	type PeppolLookupResult,
	type PeppolSmlEnvironment,
} from "./smp-lookup";

/** One participant id's lookup. */
export type PeppolReachabilityProbe = PeppolLookupResult & {
	/** A superseded scheme, still looked up (Belgium's `9925`). */
	legacy: boolean;
};

export interface PeppolReachability {
	/**
	 * The answer: the first registered probe, else the first failed one (a
	 * failure means the business cannot be called unreachable), else the first.
	 */
	answer: PeppolReachabilityProbe;
	/** Every participant id probed, in priority order. */
	probes: PeppolReachabilityProbe[];
	/** Peppol Directory business name of a registered answer, when listed. */
	name: string | null;
	/** Peppol Directory country of a registered answer, when listed. */
	countryCode: string | null;
}

/**
 * Whether a business receives documents over Peppol, from a typed identifier:
 * every candidate {@link listPeppolLookupCandidates} builds is looked up in
 * parallel (SML/SMP), then the Directory labels a registered answer. Returns
 * null when the identifier names no participant id (a bare number with no
 * country).
 *
 * Node-only, like {@link lookupPeppolParticipant}.
 */
export const lookupPeppolReachability = async (params: {
	identifier: string;
	country?: string | null;
	environment?: PeppolSmlEnvironment;
	timeoutMs?: number;
}): Promise<PeppolReachability | null> => {
	const { identifier, country, ...options } = params;
	const candidates = listPeppolLookupCandidates(identifier, country);
	const probes = await Promise.all(
		candidates.map(
			async ({ scheme, value, legacy }): Promise<PeppolReachabilityProbe> =>
				Object.assign(
					await lookupPeppolParticipant({ scheme, value, ...options }),
					{
						legacy,
					},
				),
		),
	);
	const answer =
		probes.find((probe) => probe.status === "registered") ??
		probes.find((probe) => probe.status === "error") ??
		probes[0];
	const candidate = answer && candidates[probes.indexOf(answer)];
	if (!answer || !candidate) return null;
	const directory =
		answer.status === "registered"
			? await lookupPeppolDirectory(
					buildCanonicalParticipantId(candidate.scheme, candidate.value),
					options,
				)
			: null;
	return {
		answer,
		probes,
		name: directory?.name ?? null,
		countryCode: directory?.countryCode ?? null,
	};
};
