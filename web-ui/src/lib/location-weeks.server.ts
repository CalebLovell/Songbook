import "@tanstack/react-start/server-only";

import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type {
	SpeciesFilterWeek,
	SpeciesWeekPresence,
} from "./species-filter-data.ts";
import { modelDir, stationDataDir } from "./station-paths.server.ts";

// What the station's location check allows this week, read from the files the
// station keeps (songbook/geo.py): the classifier's labels, the geomodel's
// labels, and <data dir>/location_weeks.json, the 48 weekly lists worked out
// for the station's location.

export const MODEL_LABELS_FILE = "BirdNET+_V3.0_Global_12K_Labels.csv";
export const GEOMODEL_LABELS_FILE =
	"BirdNET+_Geomodel_V3.0.5_Global_14K_Labels.txt";
export const LOCATION_WEEKS_FILE = "location_weeks.json";

const WEEKS = 48;
// Sounds the geomodel has no entry for that are allowed everywhere, every week.
const NON_ANIMAL_GROUPS = new Set(["Anthropogenic", "Geophony", "Music"]);
// The station never records people, so they aren't counted as a species.
const PEOPLE = "Homo sapiens";

export type ModelSpecies = {
	birdnetId: string;
	sciName: string;
	comName: string;
	taxonGroup: string;
};

const locationWeeksSchema = z.object({
	key: z.object({
		lat: z.number(),
		lon: z.number(),
		threshold: z.number(),
	}),
	weeks: z.array(z.array(z.coerce.string())).length(WEEKS),
	likely: z.array(z.array(z.coerce.string())).length(WEEKS),
});

export type LocationWeeks = {
	lat: number;
	lon: number;
	threshold: number;
	weeks: Set<string>[];
	likely: Set<string>[];
};

/** BirdNET's 48-week year: four weeks a month, the fourth running to the month's end. */
export function week48(day: string): number {
	const [, month, date] = day.split("-").map(Number);
	return (
		((month ?? 1) - 1) * 4 + Math.min(Math.floor(((date ?? 1) - 1) / 7) + 1, 4)
	);
}

// One CSV line, quoted fields and doubled quotes included.
function csvFields(line: string): string[] {
	const fields: string[] = [];
	let field = "";
	let quoted = false;
	for (let index = 0; index < line.length; index += 1) {
		const character = line[index];
		if (quoted) {
			if (character === '"' && line[index + 1] === '"') {
				field += '"';
				index += 1;
			} else if (character === '"') quoted = false;
			else field += character;
		} else if (character === '"') quoted = true;
		else if (character === ",") {
			fields.push(field);
			field = "";
		} else field += character;
	}
	fields.push(field);
	return fields;
}

export function parseModelLabels(text: string): ModelSpecies[] {
	const lines = text.split(/\r?\n/);
	const header = csvFields(lines[0]?.replace(/^﻿/, "") ?? "");
	const column = (name: string) => header.indexOf(name);
	const columns = {
		birdnetId: column("birdnet_id"),
		sciName: column("scientific_name"),
		comName: column("common_name"),
		taxonGroup: column("taxon_group"),
	};
	if (Object.values(columns).some((index) => index < 0)) {
		throw new Error(`${MODEL_LABELS_FILE} is missing a column`);
	}
	const result: ModelSpecies[] = [];
	for (const line of lines.slice(1)) {
		if (!line.trim()) continue;
		const fields = csvFields(line);
		const sciName = fields[columns.sciName]?.trim() ?? "";
		const birdnetId = fields[columns.birdnetId]?.trim() ?? "";
		if (!sciName || !birdnetId) continue;
		result.push({
			birdnetId,
			sciName,
			comName: fields[columns.comName]?.trim() ?? "",
			taxonGroup: fields[columns.taxonGroup]?.trim() ?? "",
		});
	}
	return result;
}

/** The first tab-separated field of each line: the ids the geomodel scores. */
export function parseGeomodelIds(text: string): Set<string> {
	const ids = new Set<string>();
	for (const line of text.split(/\r?\n/)) {
		const id = line.split("\t", 1)[0]?.trim();
		if (id) ids.add(id);
	}
	return ids;
}

export function parseLocationWeeks(text: string): LocationWeeks | null {
	let json: unknown;
	try {
		json = JSON.parse(text);
	} catch {
		return null;
	}
	const parsed = locationWeeksSchema.safeParse(json);
	if (!parsed.success) return null;
	return {
		lat: parsed.data.key.lat,
		lon: parsed.data.key.lon,
		threshold: parsed.data.key.threshold,
		weeks: parsed.data.weeks.map((ids) => new Set(ids)),
		likely: parsed.data.likely.map((ids) => new Set(ids)),
	};
}

type Cached<T> = { mtimeMs: number; size: number; value: Promise<T> };

/**
 * Reads `filePath` through `parse` once per change of the file: the cache is
 * keyed on its mtime and size. A missing or unreadable file gives null.
 */
export function cachedFileRead<T>(
	parse: (text: string) => T,
): (filePath: string) => Promise<T | null> {
	const cache = new Map<string, Cached<T | null>>();
	return async (filePath) => {
		let info: Awaited<ReturnType<typeof stat>>;
		try {
			info = await stat(filePath);
		} catch {
			cache.delete(filePath);
			return null;
		}
		const hit = cache.get(filePath);
		if (hit && hit.mtimeMs === info.mtimeMs && hit.size === info.size) {
			return hit.value;
		}
		const value = readFile(filePath, "utf8").then(
			(text) => {
				try {
					return parse(text);
				} catch {
					return null;
				}
			},
			() => null,
		);
		cache.set(filePath, { mtimeMs: info.mtimeMs, size: info.size, value });
		return value;
	};
}

export const readModelLabels = cachedFileRead(parseModelLabels);
export const readGeomodelIds = cachedFileRead(parseGeomodelIds);
export const readLocationWeeks = cachedFileRead(parseLocationWeeks);

export type LocationConfig = {
	latitude: number;
	longitude: number;
	/** SF_THRESH: the geomodel score a species needs to count as around. */
	threshold: number;
};

export type WeekSummary = {
	week: SpeciesFilterWeek;
	/** By scientific name; empty unless the week is ready. */
	presence: Map<string, SpeciesWeekPresence>;
};

/**
 * Where each species stands this week. The lists count only when they were
 * worked out for the configured location and threshold; (0, 0) is an unknown
 * location, which the station doesn't filter on.
 */
export function weekSummary({
	config,
	weeks,
	species,
	geomodelIds,
	week,
}: {
	config: LocationConfig;
	weeks: LocationWeeks | null;
	species: readonly ModelSpecies[] | null;
	geomodelIds: ReadonlySet<string> | null;
	week: number;
}): WeekSummary {
	const presence = new Map<string, SpeciesWeekPresence>();
	if (config.latitude === 0 && config.longitude === 0) {
		return { week: { state: "unknown" }, presence };
	}
	if (
		!weeks ||
		!species ||
		!geomodelIds ||
		weeks.lat !== config.latitude ||
		weeks.lon !== config.longitude ||
		weeks.threshold !== config.threshold ||
		week < 1 ||
		week > WEEKS
	) {
		return { week: { state: "pending" }, presence };
	}
	const allowedIds = weeks.weeks[week - 1] ?? new Set<string>();
	const likelyIds = weeks.likely[week - 1] ?? new Set<string>();
	let possible = 0;
	let rare = 0;
	for (const row of species) {
		if (row.sciName === PEOPLE || presence.has(row.sciName)) continue;
		const scored = geomodelIds.has(row.birdnetId);
		const allowed = scored
			? allowedIds.has(row.birdnetId)
			: NON_ANIMAL_GROUPS.has(row.taxonGroup);
		if (!allowed) {
			presence.set(row.sciName, "away");
			continue;
		}
		possible += 1;
		if (scored && !likelyIds.has(row.birdnetId)) {
			rare += 1;
			presence.set(row.sciName, "rare");
		} else presence.set(row.sciName, "allowed");
	}
	return {
		week: {
			state: "ready",
			week,
			possible,
			rare,
			latitude: weeks.lat,
			longitude: weeks.lon,
			year: yearCounts(weeks, species),
			changes: weekChanges(weeks, species, week),
		},
		presence,
	};
}

const BIRDS = "Aves";

/** Birds possible here, and of those rare here, for each of the 48 weeks. */
/**
 * Species possible here and, of those, rare here, for each of the 48 weeks.
 * `include` picks which species count: birds unless told otherwise. A species
 * the location model doesn't score (a sound) is possible every week.
 */
export function yearCounts(
	weeks: LocationWeeks,
	species: readonly ModelSpecies[],
	include: (row: ModelSpecies) => boolean = (row) => row.taxonGroup === BIRDS,
	geomodelIds: ReadonlySet<string> | null = null,
): { species: number[]; rare: number[] } {
	const counted = species.filter(
		(row) => row.sciName !== PEOPLE && include(row),
	);
	const all: number[] = [];
	const rare: number[] = [];
	for (let index = 0; index < WEEKS; index += 1) {
		const allowed = weeks.weeks[index] ?? new Set<string>();
		const likely = weeks.likely[index] ?? new Set<string>();
		let count = 0;
		let unusual = 0;
		for (const row of counted) {
			const scored = geomodelIds ? geomodelIds.has(row.birdnetId) : true;
			if (!scored) {
				if (NON_ANIMAL_GROUPS.has(row.taxonGroup)) count += 1;
				continue;
			}
			if (!allowed.has(row.birdnetId)) continue;
			count += 1;
			if (!likely.has(row.birdnetId)) unusual += 1;
		}
		all.push(count);
		rare.push(unusual);
	}
	return { species: all, rare };
}

/** Species that come and go around `week`, by common name; the year wraps. */
export function weekChanges(
	weeks: LocationWeeks,
	species: readonly ModelSpecies[],
	week: number,
): {
	arrived: string[];
	gone: string[];
	arriving: string[];
	leaving: string[];
} {
	const byId = new Map<string, ModelSpecies>();
	for (const row of species) {
		if (row.sciName !== PEOPLE && !byId.has(row.birdnetId)) {
			byId.set(row.birdnetId, row);
		}
	}
	const at = (offset: number) =>
		weeks.weeks[(week - 1 + offset + WEEKS) % WEEKS] ?? new Set<string>();
	const [last, now, next] = [at(-1), at(0), at(1)];
	const only = (from: Set<string>, without: Set<string>) =>
		[...from]
			.filter((id) => !without.has(id))
			.map((id) => byId.get(id))
			.filter((row): row is ModelSpecies => row !== undefined)
			.sort((a, b) => a.comName.localeCompare(b.comName))
			.map((row) => row.sciName);
	return {
		arrived: only(now, last),
		gone: only(last, now),
		arriving: only(next, now),
		leaving: only(now, next),
	};
}

/** Species the model knows, people left out. */
export function modelSpeciesCount(species: readonly ModelSpecies[]): number {
	return new Set(
		species.map((row) => row.sciName).filter((name) => name !== PEOPLE),
	).size;
}

export function modelLabelsPath(directory = modelDir()): string {
	return path.join(directory, MODEL_LABELS_FILE);
}

export function geomodelLabelsPath(directory = modelDir()): string {
	return path.join(directory, GEOMODEL_LABELS_FILE);
}

export function locationWeeksPath(directory = stationDataDir()): string {
	return path.join(directory, LOCATION_WEEKS_FILE);
}
