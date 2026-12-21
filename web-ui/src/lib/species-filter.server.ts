import "@tanstack/react-start/server-only";

import { createHash, randomUUID } from "node:crypto";
import {
	chmod,
	mkdir,
	readFile,
	rename,
	rm,
	stat,
	writeFile,
} from "node:fs/promises";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { openDetectionsDatabase } from "~/db/open.server.ts";
import {
	geomodelLabelsPath,
	locationWeeksPath,
	modelLabelsPath,
	modelSpeciesCount,
	readGeomodelIds,
	readLocationWeeks,
	readModelLabels,
	week48,
	weekSummary,
	yearCounts,
} from "./location-weeks.server.ts";
import {
	parseStationConfig,
	resolveSettingsPath,
	writeStationConfig,
} from "./settings-config.server.ts";
import type {
	SpeciesFilterPageData,
	SpeciesFilterRow,
	SpeciesFilterSaveInput,
	SpeciesGroupState,
	SpeciesHistorySummary,
	SpeciesListName,
} from "./species-filter-data.ts";
import {
	normalizeSpeciesFilterSave,
	RARE_CONFIDENCE,
	speciesGroupKeySchema,
} from "./species-filter-data.ts";
import {
	labelsPath,
	listsDir,
	speciesGroupsPath,
	stationDatabasePath,
} from "./station-paths.server.ts";
import { stationToday } from "./station-time.ts";

export type InstalledSpecies = { sciName: string; comName: string };

type SpeciesFilterDependencies = {
	listDirectory?: string;
	labelsPath?: string;
	groupsPath?: string;
	database?: DatabaseSync;
	databasePath?: string;
	/** The station config (songbook.conf). */
	settingsPath?: string;
	/** Where the model's label files are. */
	modelDirectory?: string;
	locationWeeksPath?: string;
	/** The station's today, YYYY-MM-DD. */
	today?: string;
};

const LIST_FILES: Record<SpeciesListName, string> = {
	custom: "include_species_list.txt",
	excluded: "exclude_species_list.txt",
	whitelisted: "whitelist_species_list.txt",
};

// Enabled species groups, one key per line, beside the lists. Missing: each
// group's default. Present but empty: none.
export const SPECIES_GROUPS_FILE = "species_groups.txt";

const speciesGroupsDefinitionSchema = z.object({
	groups: z
		.array(
			z.object({
				key: speciesGroupKeySchema,
				label: z.string().trim().min(1),
				description: z.string().trim(),
				recommended: z.boolean().default(false),
				unit: z.enum(["species", "sounds"]).default("species"),
				default: z.boolean(),
				species: z.array(z.string()),
			}),
		)
		.refine(
			(groups) =>
				new Set(groups.map((group) => group.key)).size === groups.length,
			"Group keys must be unique",
		),
});

export type SpeciesGroupDefinition = z.infer<
	typeof speciesGroupsDefinitionSchema
>["groups"][number];

export function resolveSpeciesListDirectory(): string {
	return listsDir();
}

export function resolveSpeciesLabelsPath(): string {
	return labelsPath();
}

async function readTextIfPresent(filePath: string) {
	try {
		return { exists: true, text: await readFile(filePath, "utf8") };
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") {
			return { exists: false, text: "" };
		}
		throw error;
	}
}

// labels.txt holds one "Sci_Common" line per class the classifier can emit.
export async function loadInstalledSpeciesCatalog(
	dependencies: SpeciesFilterDependencies = {},
): Promise<InstalledSpecies[]> {
	const text = await readFile(
		dependencies.labelsPath ?? resolveSpeciesLabelsPath(),
		"utf8",
	);
	const seen = new Set<string>();
	const result: InstalledSpecies[] = [];
	for (const raw of text.split(/\r?\n/)) {
		const separator = raw.indexOf("_");
		if (separator <= 0) continue;
		const sciName = raw.slice(0, separator).trim();
		const comName = raw.slice(separator + 1).trim();
		if (!sciName || !comName || seen.has(sciName)) continue;
		seen.add(sciName);
		result.push({ sciName, comName });
	}
	return sortCatalog(result);
}

// The groups the model ships; none when the file is missing or unreadable, so
// the page simply has no group section.
export async function loadSpeciesGroupDefinitions(
	dependencies: SpeciesFilterDependencies = {},
): Promise<SpeciesGroupDefinition[]> {
	try {
		const text = await readFile(
			dependencies.groupsPath ?? speciesGroupsPath(),
			"utf8",
		);
		return speciesGroupsDefinitionSchema.parse(JSON.parse(text)).groups;
	} catch {
		return [];
	}
}

/** The enabled group keys, in the definition's order. */
export function enabledSpeciesGroups(
	definitions: readonly SpeciesGroupDefinition[],
	file: { exists: boolean; text: string },
): string[] {
	if (!file.exists) {
		return definitions
			.filter((group) => group.default)
			.map((group) => group.key);
	}
	const listed = new Set(
		file.text
			.split(/\r?\n/)
			.map((line) => line.trim())
			.filter(Boolean),
	);
	return definitions
		.filter((group) => listed.has(group.key))
		.map((group) => group.key);
}

function sortCatalog(result: InstalledSpecies[]): InstalledSpecies[] {
	return result.sort(
		(a, b) =>
			a.comName.localeCompare(b.comName) || a.sciName.localeCompare(b.sciName),
	);
}

export function parseSpeciesList(
	text: string,
	catalog: InstalledSpecies[],
): { known: string[]; unresolved: string[] } {
	const knownNames = new Set(catalog.map((item) => item.sciName));
	const known: string[] = [];
	const unresolved: string[] = [];
	const seenKnown = new Set<string>();
	const seenRaw = new Set<string>();
	for (const line of text.split(/\r?\n/)) {
		const raw = line.trim();
		if (!raw) continue;
		let sciName = knownNames.has(raw) ? raw : null;
		if (!sciName) {
			const separator = raw.indexOf("_");
			const candidate = separator > 0 ? raw.slice(0, separator) : "";
			if (knownNames.has(candidate)) sciName = candidate;
		}
		if (sciName) {
			if (!seenKnown.has(sciName)) known.push(sciName);
			seenKnown.add(sciName);
		} else if (!seenRaw.has(raw)) {
			unresolved.push(raw);
			seenRaw.add(raw);
		}
	}
	return { known, unresolved };
}

type FileText = { exists: boolean; text: string };

// The config keys the page switches; both on when missing.
const LOCATION_FILTER_KEY = "LOCATION_FILTER";
const RARE_SPECIES_CHECK_KEY = "RARE_SPECIES_CHECK";
const DEFAULT_CONFIDENCE = 0.7;
const DEFAULT_SF_THRESH = 0.03;

function configSwitch(raw: string | undefined): boolean {
	return !["0", "false", "no", "off"].includes(
		(raw ?? "").trim().toLowerCase(),
	);
}

function configNumber(raw: string | undefined, fallback: number): number {
	if (raw === undefined || raw.trim() === "") return fallback;
	const value = Number(raw);
	return Number.isFinite(value) ? value : fallback;
}

async function readStationConfigValues(
	dependencies: SpeciesFilterDependencies,
): Promise<Record<string, string>> {
	try {
		return parseStationConfig(
			await readFile(
				dependencies.settingsPath ?? resolveSettingsPath(),
				"utf8",
			),
		);
	} catch {
		return {};
	}
}

// The part of the config the revision covers: the two switches, as written.
function configRevisionText(values: Record<string, string>): string {
	return [LOCATION_FILTER_KEY, RARE_SPECIES_CHECK_KEY]
		.map((key) => `${key}=${values[key] ?? ""}`)
		.join("\n");
}

type LoadedLists = {
	parsed: Record<SpeciesListName, ReturnType<typeof parseSpeciesList>>;
	files: Record<SpeciesListName, FileText>;
	groupsFile: FileText;
	revision: string;
};

async function loadLists(
	listDirectory: string,
	catalog: InstalledSpecies[],
	configText: string,
): Promise<LoadedLists> {
	const entries = await Promise.all(
		(Object.entries(LIST_FILES) as [SpeciesListName, string][]).map(
			async ([name, fileName]) =>
				[
					name,
					await readTextIfPresent(path.join(listDirectory, fileName)),
				] as const,
		),
	);
	const files = Object.fromEntries(entries) as LoadedLists["files"];
	const groupsFile = await readTextIfPresent(
		path.join(listDirectory, SPECIES_GROUPS_FILE),
	);
	const hash = createHash("sha256");
	const hashed: [string, FileText][] = [
		...(Object.keys(LIST_FILES) as SpeciesListName[]).map(
			(name) => [name, files[name]] as [string, FileText],
		),
		["groups", groupsFile],
		["config", { exists: true, text: configText }],
	];
	for (const [name, file] of hashed) {
		hash.update(name);
		hash.update("\0");
		hash.update(file.exists ? "1" : "0");
		hash.update("\0");
		hash.update(file.text);
		hash.update("\0");
	}
	return {
		files,
		groupsFile,
		revision: hash.digest("hex"),
		parsed: Object.fromEntries(
			(Object.keys(LIST_FILES) as SpeciesListName[]).map((name) => [
				name,
				parseSpeciesList(files[name].text, catalog),
			]),
		) as LoadedLists["parsed"],
	};
}

type HistoryRow = {
	sciName: string;
	detections: number;
	maxConfidence: number | null;
	lastSeen: string | null;
	recordings: number;
};

function historyBySpecies(
	database: DatabaseSync,
): Map<string, SpeciesHistorySummary> {
	const rows = database
		.prepare(
			`SELECT Sci_Name sciName,
			 COUNT(*) detections,
			 MAX(Confidence) maxConfidence,
			 MAX(Date || 'T' || Time) lastSeen,
			 COUNT(DISTINCT Date || char(0) || Com_Name || char(0) || File_Name) recordings
			 FROM detections GROUP BY Sci_Name`,
		)
		.all() as HistoryRow[];
	return new Map(
		rows.map((row) => [
			row.sciName,
			{
				detections: Number(row.detections),
				maxConfidence:
					row.maxConfidence === null ? null : Number(row.maxConfidence),
				lastSeen: row.lastSeen,
				recordings: Number(row.recordings),
			},
		]),
	);
}

function openHistoryDatabase(dependencies: SpeciesFilterDependencies) {
	if (dependencies.database) {
		return { database: dependencies.database, owned: false };
	}
	const databasePath = dependencies.databasePath ?? stationDatabasePath();
	return {
		database: openDetectionsDatabase(databasePath, { readOnly: true }),
		owned: true,
	};
}

export async function loadSpeciesFilterPage(
	dependencies: SpeciesFilterDependencies = {},
): Promise<SpeciesFilterPageData> {
	const listDirectory =
		dependencies.listDirectory ?? resolveSpeciesListDirectory();
	const catalog = await loadInstalledSpeciesCatalog(dependencies);
	const config = await readStationConfigValues(dependencies);
	const lists = await loadLists(
		listDirectory,
		catalog,
		configRevisionText(config),
	);
	const groupDefinitions = await loadSpeciesGroupDefinitions(dependencies);
	const directory = dependencies.modelDirectory;
	const [modelLabels, geomodelIds, weeks] = await Promise.all([
		readModelLabels(modelLabelsPath(directory)),
		readGeomodelIds(geomodelLabelsPath(directory)),
		readLocationWeeks(dependencies.locationWeeksPath ?? locationWeeksPath()),
	]);
	const summary = weekSummary({
		config: {
			latitude: configNumber(config.LATITUDE, 0),
			longitude: configNumber(config.LONGITUDE, 0),
			threshold: configNumber(config.SF_THRESH, DEFAULT_SF_THRESH),
		},
		weeks,
		species: modelLabels,
		geomodelIds,
		week: week48(dependencies.today ?? stationToday()),
	});
	const groupOf = new Map<string, string>();
	for (const group of groupDefinitions) {
		for (const sciName of group.species) {
			if (!groupOf.has(sciName)) groupOf.set(sciName, group.key);
		}
	}
	let history = new Map<string, SpeciesHistorySummary>();
	let opened: ReturnType<typeof openHistoryDatabase> | null = null;
	try {
		opened = openHistoryDatabase(dependencies);
		history = historyBySpecies(opened.database);
	} catch (error) {
		if (dependencies.database || dependencies.databasePath) throw error;
	} finally {
		if (opened?.owned) opened.database.close();
	}
	const memberships = {
		custom: new Set(lists.parsed.custom.known),
		excluded: new Set(lists.parsed.excluded.known),
		whitelisted: new Set(lists.parsed.whitelisted.known),
	};
	const emptyHistory: SpeciesHistorySummary = {
		detections: 0,
		maxConfidence: null,
		lastSeen: null,
		recordings: 0,
	};
	const rows: SpeciesFilterRow[] = catalog.map((species) => ({
		...species,
		custom: memberships.custom.has(species.sciName),
		excluded: memberships.excluded.has(species.sciName),
		whitelisted: memberships.whitelisted.has(species.sciName),
		history: history.get(species.sciName) ?? emptyHistory,
		group: groupOf.get(species.sciName) ?? null,
		// Ready lists drop anything they don't allow, a name the model's
		// labels lack included.
		week:
			summary.week.state === "ready"
				? (summary.presence.get(species.sciName) ?? "away")
				: null,
	}));
	const enabledGroups = new Set(
		enabledSpeciesGroups(groupDefinitions, lists.groupsFile),
	);
	const groups: SpeciesGroupState[] = groupDefinitions.map((group) => ({
		key: group.key,
		label: group.label,
		description: group.description,
		recommended: group.recommended,
		default: group.default,
		enabled: enabledGroups.has(group.key),
		species: group.species.length,
		unit: group.unit,
	}));
	return {
		revision: lists.revision,
		rows,
		customMode: lists.parsed.custom.known.length > 0,
		unresolved: {
			custom: lists.parsed.custom.unresolved,
			excluded: lists.parsed.excluded.unresolved,
			whitelisted: lists.parsed.whitelisted.unresolved,
		},
		listFiles: {
			custom: lists.files.custom.exists,
			excluded: lists.files.excluded.exists,
			whitelisted: lists.files.whitelisted.exists,
		},
		groups,
		locationFilter: configSwitch(config[LOCATION_FILTER_KEY]),
		rareSpeciesCheck: configSwitch(config[RARE_SPECIES_CHECK_KEY]),
		minimum: configNumber(config.CONFIDENCE, DEFAULT_CONFIDENCE),
		rareMinimum: Math.max(
			configNumber(config.CONFIDENCE, DEFAULT_CONFIDENCE),
			RARE_CONFIDENCE,
		),
		modelSpecies: modelLabels ? modelSpeciesCount(modelLabels) : null,
		// The year's counts follow the groups being recorded, like the week's.
		week:
			summary.week.state === "ready" && weeks && modelLabels
				? {
						...summary.week,
						year: yearCounts(
							weeks,
							modelLabels,
							(row) => enabledGroups.has(groupOf.get(row.sciName) ?? ""),
							geomodelIds,
						),
					}
				: summary.week,
	};
}

let saveQueue: Promise<void> = Promise.resolve();

function withSaveLock<T>(operation: () => Promise<T>): Promise<T> {
	const result = saveQueue.then(operation, operation);
	saveQueue = result.then(
		() => undefined,
		() => undefined,
	);
	return result;
}

function serializeKnown(names: string[], catalog: InstalledSpecies[]) {
	const byScientific = new Map(catalog.map((item) => [item.sciName, item]));
	return names
		.map((name) => {
			const item = byScientific.get(name);
			if (!item) throw new Error(`Unsupported installed species: ${name}`);
			return `${item.sciName}_${item.comName}`;
		})
		.sort((a, b) => a.localeCompare(b));
}

// Writes (or, for null, removes) every named file as one change: if any step
// fails, the files already swapped are put back.
async function replaceAllLists(
	listDirectory: string,
	contents: Record<string, string | null>,
) {
	await mkdir(listDirectory, { recursive: true });
	const token = `${process.pid}-${randomUUID()}`;
	const records = await Promise.all(
		Object.entries(contents).map(async ([fileName, content]) => {
			const target = path.join(listDirectory, fileName);
			const temporary = `${target}.tmp-${token}`;
			const backup = `${target}.bak-${token}`;
			let mode = 0o644;
			let existed = true;
			try {
				mode = (await stat(target)).mode;
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code === "ENOENT") existed = false;
				else throw error;
			}
			if (content !== null) {
				await writeFile(temporary, content, { encoding: "utf8", mode });
				await chmod(temporary, mode);
			}
			return {
				target,
				remove: content === null,
				temporary,
				backup,
				existed,
				backedUp: false,
				installed: false,
			};
		}),
	);
	try {
		for (const record of records) {
			if (record.existed) {
				await rename(record.target, record.backup);
				record.backedUp = true;
			}
			if (record.remove) continue;
			await rename(record.temporary, record.target);
			record.installed = true;
		}
	} catch (error) {
		const rollbackErrors: unknown[] = [];
		for (const record of [...records].reverse()) {
			try {
				if (record.installed) await rm(record.target, { force: true });
				if (record.backedUp) await rename(record.backup, record.target);
			} catch (rollbackError) {
				rollbackErrors.push(rollbackError);
			}
		}
		if (rollbackErrors.length) {
			throw new AggregateError(
				[error, ...rollbackErrors],
				"Species lists failed to save and could not be fully restored",
			);
		}
		throw error;
	} finally {
		await Promise.all(
			records.flatMap((record) => [
				rm(record.temporary, { force: true }),
				rm(record.backup, { force: true }),
			]),
		);
	}
}

// null removes the file, so every group goes back to its default.
async function groupsFileContent(
	groups: string[] | null,
	dependencies: SpeciesFilterDependencies,
): Promise<string | null> {
	if (groups === null) return null;
	const definitions = await loadSpeciesGroupDefinitions(dependencies);
	const known = new Set(definitions.map((group) => group.key));
	const unknown = groups.find((key) => !known.has(key));
	if (unknown !== undefined) {
		throw new Error(`Unknown species group: ${unknown}`);
	}
	const enabled = new Set(groups);
	const lines = definitions
		.filter((group) => enabled.has(group.key))
		.map((group) => group.key);
	return lines.length ? `${lines.join("\n")}\n` : "";
}

export async function saveSpeciesFilterLists(
	input: SpeciesFilterSaveInput,
	dependencies: SpeciesFilterDependencies = {},
): Promise<{ revision: string }> {
	const parsedInput = normalizeSpeciesFilterSave(input);
	return withSaveLock(async () => {
		const listDirectory =
			dependencies.listDirectory ?? resolveSpeciesListDirectory();
		const catalog = await loadInstalledSpeciesCatalog(dependencies);
		const config = await readStationConfigValues(dependencies);
		const current = await loadLists(
			listDirectory,
			catalog,
			configRevisionText(config),
		);
		if (current.revision !== parsedInput.revision) {
			throw new Error(
				"Species lists changed since this page was loaded. Reload and review your changes.",
			);
		}
		const removals = new Map<SpeciesListName, Set<string>>(
			(Object.keys(LIST_FILES) as SpeciesListName[]).map((name) => [
				name,
				new Set(
					parsedInput.removeUnresolved
						.filter((entry) => entry.list === name)
						.map((entry) => entry.raw),
				),
			]),
		);
		const effectiveLists = {
			custom: new Set(parsedInput.custom),
			excluded: new Set(parsedInput.excluded),
			whitelisted: new Set(parsedInput.whitelisted),
		};
		for (const sciName of effectiveLists.excluded) {
			effectiveLists.custom.delete(sciName);
			effectiveLists.whitelisted.delete(sciName);
		}
		if (effectiveLists.custom.size > 0) {
			for (const sciName of effectiveLists.whitelisted) {
				effectiveLists.custom.add(sciName);
			}
		}
		const contents: Record<string, string | null> = Object.fromEntries(
			(Object.keys(LIST_FILES) as SpeciesListName[]).map((name) => {
				const known = serializeKnown([...effectiveLists[name]], catalog);
				const unresolved = current.parsed[name].unresolved.filter(
					(raw) => !removals.get(name)?.has(raw),
				);
				const lines = [...known, ...unresolved];
				return [LIST_FILES[name], lines.length ? `${lines.join("\n")}\n` : ""];
			}),
		);
		if (parsedInput.groups !== undefined) {
			contents[SPECIES_GROUPS_FILE] = await groupsFileContent(
				parsedInput.groups,
				dependencies,
			);
		}
		const switches: Record<string, string> = {};
		if (parsedInput.locationFilter !== undefined) {
			switches[LOCATION_FILTER_KEY] = parsedInput.locationFilter ? "1" : "0";
		}
		if (parsedInput.rareSpeciesCheck !== undefined) {
			switches[RARE_SPECIES_CHECK_KEY] = parsedInput.rareSpeciesCheck
				? "1"
				: "0";
		}
		// The config first: if it can't be written, nothing has changed.
		if (Object.keys(switches).length > 0) {
			await writeStationConfig(
				switches,
				dependencies.settingsPath ?? resolveSettingsPath(),
			);
		}
		await replaceAllLists(listDirectory, contents);
		return {
			revision: (
				await loadLists(
					listDirectory,
					catalog,
					configRevisionText(await readStationConfigValues(dependencies)),
				)
			).revision,
		};
	});
}
