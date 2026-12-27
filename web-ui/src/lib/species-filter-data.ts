import { z } from "zod";

const SPECIES_LIST_LIMIT = 7_000;
const SPECIES_GROUP_LIMIT = 64;

/** A species' exception: kept whatever the filters say, or never saved. */
export type SpeciesException = "always" | "never";
export type SpeciesListName = "excluded" | "whitelisted";

export type SpeciesHistorySummary = {
	detections: number;
	maxConfidence: number | null;
	lastSeen: string | null;
	recordings: number;
};

/**
 * Where a species stands with the location check this week: allowed, allowed
 * but rare here (needs a clearer call), or not around here. null when the
 * location is unknown or the week lists aren't worked out yet.
 */
export type SpeciesWeekPresence = "allowed" | "rare" | "away";

export type SpeciesFilterRow = {
	sciName: string;
	comName: string;
	excluded: boolean;
	whitelisted: boolean;
	history: SpeciesHistorySummary;
	/** The species group it belongs to, or null when no group lists it. */
	group: string | null;
	week: SpeciesWeekPresence | null;
};

/**
 * The location check this week. unknown: the station has no location (0, 0),
 * so nothing is filtered by it. pending: the station hasn't worked out the
 * week lists for its current location yet.
 */
export type SpeciesFilterWeek = "unknown" | "pending" | "ready";

// A group switches a whole class of sounds on or off at once
// (<model dir>/species_groups.json, enabled keys in <lists dir>/species_groups.txt).
export type SpeciesGroupState = {
	key: string;
	label: string;
	description: string;
	recommended: boolean;
	default: boolean;
	enabled: boolean;
	/** Species in the group. */
	species: number;
	/** What its members are called in counts: sirens and fire are sounds, not species. */
	unit: "species" | "sounds";
};

export type SpeciesFilterPageData = {
	revision: string;
	rows: SpeciesFilterRow[];
	/** The definition's order; empty without a definition. */
	groups: SpeciesGroupState[];
	/** LOCATION_FILTER: drop species not found near the station this week. */
	locationFilter: boolean;
	/** RARE_SPECIES_CHECK: species rare here this week need a clearer call. */
	rareSpeciesCheck: boolean;
	/** The score a rare species needs, 0–1. */
	rareMinimum: number;
	week: SpeciesFilterWeek;
};

const scientificNamePattern = /^[\p{L}][\p{L}.'-]*(?: [\p{L}][\p{L}.'-]*)*$/u;

const scientificNameSchema = z
	.string()
	.min(3)
	.max(160)
	.refine((value) => value === value.trim(), "Must not contain outer spaces")
	.regex(scientificNamePattern, "Must be a scientific name");

const revisionSchema = z.string().min(1).max(128);
const knownListSchema = z.array(scientificNameSchema).max(SPECIES_LIST_LIMIT);
export const speciesGroupKeySchema = z
	.string()
	.min(1)
	.max(64)
	.regex(/^[a-z][a-z0-9_]*$/, "Must be a group key");

export const speciesFilterSaveSchema = z
	.object({
		revision: revisionSchema,
		excluded: knownListSchema,
		whitelisted: knownListSchema,
		// Left out: species_groups.txt stays as it is. null: back to each
		// group's default (the file is removed). A list: exactly these are on.
		groups: z
			.array(speciesGroupKeySchema)
			.max(SPECIES_GROUP_LIMIT)
			.nullable()
			.optional(),
		// Left out: the station config's value stays as it is.
		locationFilter: z.boolean().optional(),
		rareSpeciesCheck: z.boolean().optional(),
	})
	.strict();

export type SpeciesFilterSaveInput = z.infer<typeof speciesFilterSaveSchema>;

export function speciesFilterResetInput(
	revision: string,
): SpeciesFilterSaveInput {
	return speciesFilterSaveSchema.parse({
		revision,
		excluded: [],
		whitelisted: [],
		groups: null,
		locationFilter: true,
		rareSpeciesCheck: true,
	});
}

export function exceptionFor(
	species: Pick<SpeciesFilterRow, "excluded" | "whitelisted">,
): SpeciesException | null {
	if (species.excluded) return "never";
	if (species.whitelisted) return "always";
	return null;
}

/** The save with one species set to `exception`, or back to the filters for null. */
export function withException(
	current: SpeciesFilterSaveInput,
	sciName: string,
	exception: SpeciesException | null,
): SpeciesFilterSaveInput {
	const without = (names: string[]) => names.filter((name) => name !== sciName);
	return speciesFilterSaveSchema.parse({
		...current,
		excluded: [
			...without(current.excluded),
			...(exception === "never" ? [sciName] : []),
		],
		whitelisted: [
			...without(current.whitelisted),
			...(exception === "always" ? [sciName] : []),
		],
	});
}

function stableUnique(values: unknown): string[] {
	if (!Array.isArray(values)) return [];
	const seen = new Set<string>();
	const result: string[] = [];
	for (const value of values) {
		if (typeof value !== "string") continue;
		const normalized = value.trim();
		if (seen.has(normalized)) continue;
		seen.add(normalized);
		result.push(normalized);
	}
	return result;
}

export function normalizeSpeciesFilterSave(
	input: Record<string, unknown>,
): SpeciesFilterSaveInput {
	return speciesFilterSaveSchema.parse({
		revision:
			typeof input.revision === "string"
				? input.revision.trim()
				: input.revision,
		excluded: stableUnique(input.excluded),
		whitelisted: stableUnique(input.whitelisted),
		...(input.groups === undefined
			? {}
			: { groups: input.groups === null ? null : stableUnique(input.groups) }),
		...(input.locationFilter === undefined
			? {}
			: { locationFilter: input.locationFilter }),
		...(input.rareSpeciesCheck === undefined
			? {}
			: { rareSpeciesCheck: input.rareSpeciesCheck }),
	});
}

/** The enabled group keys once `key` is switched to `on`, in the groups' order. */
export function enabledGroupsWith(
	groups: readonly Pick<SpeciesGroupState, "key" | "enabled">[],
	key: string,
	on: boolean,
): string[] {
	return groups
		.filter((group) => (group.key === key ? on : group.enabled))
		.map((group) => group.key);
}

/** The score a species rare here this week needs (the station's RARE_CONFIDENCE). */
export const RARE_CONFIDENCE = 0.85;

/** What the station does this week with a species heard at or above CONFIDENCE. */
export type SpeciesOutcome =
	| { kind: "never" }
	| { kind: "always" }
	| { kind: "group-off"; group: string }
	| { kind: "away" }
	| { kind: "unknown" }
	| { kind: "rare"; minimum: number }
	| { kind: "recorded"; group: string | null };

export type SpeciesOutcomeInput = {
	excluded: boolean;
	whitelisted: boolean;
	/** The species' group key, or null. */
	group: string | null;
	week: SpeciesWeekPresence | null;
};

export type SpeciesOutcomeContext = {
	/** Disabled group keys. */
	groupsOff: ReadonlySet<string>;
	locationFilter: boolean;
	rareSpeciesCheck: boolean;
	rareMinimum: number;
	/** The location check's state; "unknown" filters nothing. */
	weekState: SpeciesFilterWeek;
};

/**
 * The station's checks in its order (songbook/analyzer.py `pick_detections`):
 * Never, Always, the species groups, the location, then the rare species
 * check (which, like the station, needs the location check on).
 */
export function speciesOutcome(
	species: SpeciesOutcomeInput,
	context: SpeciesOutcomeContext,
): SpeciesOutcome {
	if (species.excluded) return { kind: "never" };
	if (species.whitelisted) return { kind: "always" };
	if (species.group !== null && context.groupsOff.has(species.group)) {
		return { kind: "group-off", group: species.group };
	}
	// The station works out the rare species with the location's week lists,
	// so with Location off nothing is held as rare either (pipeline.py).
	if (context.locationFilter && context.weekState !== "unknown") {
		if (context.weekState === "pending" || species.week === null) {
			return { kind: "unknown" };
		}
		if (species.week === "away") return { kind: "away" };
		if (context.rareSpeciesCheck && species.week === "rare") {
			return { kind: "rare", minimum: context.rareMinimum };
		}
	}
	return { kind: "recorded", group: species.group };
}
