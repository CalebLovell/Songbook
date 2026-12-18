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

export type SpeciesFilterRow = {
	sciName: string;
	comName: string;
	custom: boolean;
	excluded: boolean;
	whitelisted: boolean;
	history: SpeciesHistorySummary;
};

// A group switches a whole class of non-bird sounds on or off at once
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
	/** Of those, how many the station has ever detected. */
	heard: number;
};

type UnresolvedSpeciesLists = Record<SpeciesListName, string[]>;

export type SpeciesFilterPageData = {
	revision: string;
	rows: SpeciesFilterRow[];
	unresolved: UnresolvedSpeciesLists;
	customMode: boolean;
	listFiles: Record<SpeciesListName, boolean>;
	/** Recommended first, then the definition's order; empty without a definition. */
	groups: SpeciesGroupState[];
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
