import { z } from "zod";

const SPECIES_LIST_LIMIT = 7_000;
const UNRESOLVED_REMOVAL_LIMIT = 1_000;
const SPECIES_GROUP_LIMIT = 64;

export type SpeciesStatus = "automatic" | "custom" | "always" | "never";
export type SpeciesListName = "custom" | "excluded" | "whitelisted";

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
	custom: boolean;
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
export type SpeciesFilterWeek =
	| { state: "unknown" }
	| { state: "pending" }
	| {
			state: "ready";
			/** BirdNET's 48-week year, 1–48. */
			week: number;
			/** Species allowed here this week. */
			possible: number;
			/** Of those, how many are rare here this week. */
			rare: number;
			/** Where the lists were worked out for. */
			latitude: number;
			longitude: number;
			/** Species possible here in the groups being recorded and, of those, rare here, for each of the 48 weeks. */
			year: { species: number[]; rare: number[] };
			/** Scientific names, by common name, that change between weeks. */
			changes: {
				/** Here this week, not last week. */
				arrived: string[];
				/** Here last week, not this week. */
				gone: string[];
				/** Not here this week, here next week. */
				arriving: string[];
				/** Here this week, not next week. */
				leaving: string[];
			};
	  };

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
	/** Of those, how many the station has ever detected. */
};

type UnresolvedSpeciesLists = Record<SpeciesListName, string[]>;

export type SpeciesFilterPageData = {
	revision: string;
	rows: SpeciesFilterRow[];
	unresolved: UnresolvedSpeciesLists;
	customMode: boolean;
	listFiles: Record<SpeciesListName, boolean>;
	/** The definition's order; empty without a definition. */
	groups: SpeciesGroupState[];
	/** LOCATION_FILTER: drop species not found near the station this week. */
	locationFilter: boolean;
	/** RARE_SPECIES_CHECK: species rare here this week need a clearer call. */
	rareSpeciesCheck: boolean;
	/** The score a species needs to be saved (CONFIDENCE), 0–1. */
	minimum: number;
	/** The score a rare species needs, 0–1. */
	rareMinimum: number;
	/** Species the model knows, people left out; null when its labels can't be read. */
	modelSpecies: number | null;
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
const unresolvedRemovalSchema = z
	.object({
		list: z.enum(["custom", "excluded", "whitelisted"]),
		raw: z
			.string()
			.min(1)
			.max(512)
			.refine(
				(value) => value === value.trim(),
				"Must not contain outer spaces",
			),
	})
	.strict();

export const speciesGroupKeySchema = z
	.string()
	.min(1)
	.max(64)
	.regex(/^[a-z][a-z0-9_]*$/, "Must be a group key");

export const speciesFilterSaveSchema = z
	.object({
		revision: revisionSchema,
		custom: knownListSchema,
		excluded: knownListSchema,
		whitelisted: knownListSchema,
		removeUnresolved: z
			.array(unresolvedRemovalSchema)
			.max(UNRESOLVED_REMOVAL_LIMIT),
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

export type UnresolvedEntry = z.infer<typeof unresolvedRemovalSchema>;

export function unresolvedEntriesLeft(
	unresolved: UnresolvedSpeciesLists,
	removed: readonly UnresolvedEntry[],
): UnresolvedEntry[] {
	const names: SpeciesListName[] = ["custom", "excluded", "whitelisted"];
	return names.flatMap((list) =>
		unresolved[list]
			.filter(
				(raw) =>
					!removed.some((entry) => entry.list === list && entry.raw === raw),
			)
			.map((raw) => ({ list, raw })),
	);
}

export function speciesFilterResetInput(
	revision: string,
): SpeciesFilterSaveInput {
	return speciesFilterSaveSchema.parse({
		revision,
		custom: [],
		excluded: [],
		whitelisted: [],
		removeUnresolved: [],
		groups: null,
		locationFilter: true,
		rareSpeciesCheck: true,
	});
}

export function speciesFilterInputWithStatus(
	current: SpeciesFilterSaveInput,
	selected: readonly string[],
	status: SpeciesStatus,
): SpeciesFilterSaveInput {
	const custom = new Set(current.custom);
	const excluded = new Set(current.excluded);
	const whitelisted = new Set(current.whitelisted);
	const membership = applySpeciesStatus(status);

	for (const sciName of selected) {
		membership.custom ? custom.add(sciName) : custom.delete(sciName);
		membership.excluded ? excluded.add(sciName) : excluded.delete(sciName);
		membership.whitelisted
			? whitelisted.add(sciName)
			: whitelisted.delete(sciName);
	}

	return speciesFilterSaveSchema.parse({
		...current,
		custom: [...custom],
		excluded: [...excluded],
		whitelisted: [...whitelisted],
	});
}

type SpeciesMembership = {
	custom: boolean;
	excluded: boolean;
	whitelisted: boolean;
};

export function speciesStatusFor({
	custom,
	excluded,
	whitelisted,
}: SpeciesMembership): SpeciesStatus {
	if (excluded) return "never";
	if (whitelisted) return "always";
	if (custom) return "custom";
	return "automatic";
}

export function applySpeciesStatus(status: SpeciesStatus): SpeciesMembership {
	if (status === "never") {
		return { custom: false, excluded: true, whitelisted: false };
	}
	if (status === "always") {
		return { custom: false, excluded: false, whitelisted: true };
	}
	if (status === "custom") {
		return { custom: true, excluded: false, whitelisted: false };
	}
	return { custom: false, excluded: false, whitelisted: false };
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
	const removals = Array.isArray(input.removeUnresolved)
		? input.removeUnresolved
				.map((entry) => {
					if (!entry || typeof entry !== "object") return null;
					const candidate = entry as Record<string, unknown>;
					return {
						list: candidate.list,
						raw:
							typeof candidate.raw === "string"
								? candidate.raw.trim()
								: candidate.raw,
					};
				})
				.filter((entry) => entry !== null)
		: [];
	const seenRemovals = new Set<string>();
	const uniqueRemovals = removals.filter((entry) => {
		const key = `${String(entry.list)}\0${String(entry.raw)}`;
		if (seenRemovals.has(key)) return false;
		seenRemovals.add(key);
		return true;
	});

	return speciesFilterSaveSchema.parse({
		revision:
			typeof input.revision === "string"
				? input.revision.trim()
				: input.revision,
		custom: stableUnique(input.custom),
		excluded: stableUnique(input.excluded),
		whitelisted: stableUnique(input.whitelisted),
		removeUnresolved: uniqueRemovals,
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
	| { kind: "not-on-list" }
	| { kind: "never" }
	| { kind: "always" }
	| { kind: "group-off"; group: string }
	| { kind: "away" }
	| { kind: "unknown" }
	| { kind: "rare"; minimum: number }
	| { kind: "recorded"; group: string | null };

export type SpeciesOutcomeInput = {
	custom: boolean;
	excluded: boolean;
	whitelisted: boolean;
	/** True once any species is Custom: only the include list is recorded. */
	customMode: boolean;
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
	weekState: SpeciesFilterWeek["state"];
};

/**
 * The station's checks in its order (songbook/analyzer.py `pick_detections`):
 * the include list, the exclude list, Always, the species groups, the
 * location, then the rare species check (which, like the station, needs the
 * location check on). Always is on the include list in
 * Custom mode (the save puts it there), so it passes that check too.
 */
export function speciesOutcome(
	species: SpeciesOutcomeInput,
	context: SpeciesOutcomeContext,
): SpeciesOutcome {
	const onIncludeList =
		species.custom || (species.customMode && species.whitelisted);
	if (species.customMode && !onIncludeList) return { kind: "not-on-list" };
	if (species.excluded) return { kind: "never" };
	if (species.whitelisted) return { kind: "always" };
	if (
		species.group !== null &&
		context.groupsOff.has(species.group) &&
		!onIncludeList
	) {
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

export const SPECIES_SHOW_FILTERS = [
	"all",
	"recorded",
	"not-recorded",
	"unusual",
	"overrides",
] as const;

export type SpeciesShowFilter = (typeof SPECIES_SHOW_FILTERS)[number];

const RECORDED_OUTCOMES = new Set<SpeciesOutcome["kind"]>([
	"recorded",
	"always",
	"rare",
]);
const DROPPED_OUTCOMES = new Set<SpeciesOutcome["kind"]>([
	"not-on-list",
	"never",
	"group-off",
	"away",
]);

/**
 * Recorded counts a rare species, which is kept with a clear enough call.
 * Unusual is every species rare here this week, whether its group is on or not.
 */
export function speciesMatchesShow(
	outcome: SpeciesOutcome,
	status: SpeciesStatus,
	show: SpeciesShowFilter,
	week: SpeciesWeekPresence | null = null,
): boolean {
	switch (show) {
		case "all":
			return true;
		case "recorded":
			return RECORDED_OUTCOMES.has(outcome.kind);
		case "not-recorded":
			return DROPPED_OUTCOMES.has(outcome.kind);
		case "unusual":
			return week === "rare";
		case "overrides":
			return status !== "automatic";
	}
}
