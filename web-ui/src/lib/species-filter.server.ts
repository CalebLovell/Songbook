import "@tanstack/react-start/server-only";

import { createHash, randomUUID } from "node:crypto";
import {
	access,
	chmod,
	mkdir,
	readFile,
	rename,
	rm,
	stat,
	writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { openDetectionsDatabase } from "~/db/open.server.ts";
import type {
	SpeciesFilterPageData,
	SpeciesFilterRow,
	SpeciesFilterSaveInput,
	SpeciesHistorySummary,
	SpeciesListName,
} from "./species-filter-data.ts";
import { normalizeSpeciesFilterSave } from "./species-filter-data.ts";

export type InstalledSpecies = { sciName: string; comName: string };

type SpeciesFilterDependencies = {
	listDirectory?: string;
	modelDirectory?: string;
	database?: DatabaseSync;
	databasePath?: string;
	extractedRoot?: string;
};

const DETECTION_MODEL = "BirdNET_GLOBAL_6K_V2.4_Model_FP16";
const V3_LABELS_FILE = "BirdNET+_V3.0_Global_12K_Labels.csv";

const LIST_FILES: Record<SpeciesListName, string> = {
	custom: "include_species_list.txt",
	excluded: "exclude_species_list.txt",
	whitelisted: "whitelist_species_list.txt",
};

export function resolveSpeciesListDirectory(): string {
	return (
		process.env.BIRDNET_SPECIES_LIST_DIR ?? path.join(homedir(), "BirdNET-Pi")
	);
}

export function resolveSpeciesModelDirectory(): string {
	return (
		process.env.BIRDNET_MODEL_DIR ?? path.resolve(process.cwd(), "../model")
	);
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

export async function loadInstalledSpeciesCatalog(
	dependencies: SpeciesFilterDependencies = {},
): Promise<InstalledSpecies[]> {
	const modelDirectory =
		dependencies.modelDirectory ?? resolveSpeciesModelDirectory();
	const v3 = await loadV3SpeciesCatalog(modelDirectory);
	if (v3) return v3;
	const [labelsText, localizedText] = await Promise.all([
		readFile(
			path.join(modelDirectory, `${DETECTION_MODEL}_Labels.txt`),
			"utf8",
		),
		readFile(path.join(modelDirectory, "l18n", "labels_en.json"), "utf8"),
	]);
	const localized = JSON.parse(localizedText) as Record<string, unknown>;
	const seen = new Set<string>();
	const result: InstalledSpecies[] = [];
	for (const raw of labelsText.split(/\r?\n/)) {
		const label = raw.trim();
		const separator = label.indexOf("_");
		const legacyScientific = separator > 0 ? label.slice(0, separator) : "";
		const sciName =
			typeof localized[label] === "string"
				? label
				: typeof localized[legacyScientific] === "string"
					? legacyScientific
					: label;
		const comName = localized[sciName];
		if (!sciName || typeof comName !== "string" || !comName.trim()) continue;
		if (seen.has(sciName)) continue;
		seen.add(sciName);
		result.push({ sciName, comName: comName.trim() });
	}
	return sortCatalog(result);
}

// BirdNET+ V3 stations: labels.txt holds the active model's "Sci_Common" lines.
async function loadV3SpeciesCatalog(
	modelDirectory: string,
): Promise<InstalledSpecies[] | null> {
	try {
		await access(path.join(modelDirectory, V3_LABELS_FILE));
	} catch {
		return null;
	}
	const labels = await readTextIfPresent(
		path.join(modelDirectory, "labels.txt"),
	);
	if (!labels.exists) return null;
	const seen = new Set<string>();
	const result: InstalledSpecies[] = [];
	for (const raw of labels.text.split(/\r?\n/)) {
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

type LoadedLists = {
	parsed: Record<SpeciesListName, ReturnType<typeof parseSpeciesList>>;
	files: Record<SpeciesListName, { exists: boolean; text: string }>;
	revision: string;
};

async function loadLists(
	listDirectory: string,
	catalog: InstalledSpecies[],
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
	const hash = createHash("sha256");
	for (const name of Object.keys(LIST_FILES) as SpeciesListName[]) {
		hash.update(name);
		hash.update("\0");
		hash.update(files[name].exists ? "1" : "0");
		hash.update("\0");
		hash.update(files[name].text);
		hash.update("\0");
	}
	return {
		files,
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
	const databasePath =
		dependencies.databasePath ??
		process.env.BIRDNET_DB_PATH ??
		path.resolve(process.cwd(), "../scripts/birds.db");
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
	const lists = await loadLists(listDirectory, catalog);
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

async function replaceAllLists(
	listDirectory: string,
	contents: Record<SpeciesListName, string>,
) {
	await mkdir(listDirectory, { recursive: true });
	const token = `${process.pid}-${randomUUID()}`;
	const records = await Promise.all(
		(Object.entries(LIST_FILES) as [SpeciesListName, string][]).map(
			async ([name, fileName]) => {
				const target = path.join(listDirectory, fileName);
				const temporary = `${target}.tmp-${token}`;
				const backup = `${target}.bak-${token}`;
				let mode = 0o644;
				let existed = true;
				try {
					mode = (await stat(target)).mode;
				} catch (error) {
					if ((error as NodeJS.ErrnoException).code === "ENOENT")
						existed = false;
					else throw error;
				}
				await writeFile(temporary, contents[name], { encoding: "utf8", mode });
				await chmod(temporary, mode);
				return {
					target,
					temporary,
					backup,
					existed,
					backedUp: false,
					installed: false,
				};
			},
		),
	);
	try {
		for (const record of records) {
			if (record.existed) {
				await rename(record.target, record.backup);
				record.backedUp = true;
			}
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

export async function saveSpeciesFilterLists(
	input: SpeciesFilterSaveInput,
	dependencies: SpeciesFilterDependencies = {},
): Promise<{ revision: string }> {
	const parsedInput = normalizeSpeciesFilterSave(input);
	return withSaveLock(async () => {
		const listDirectory =
			dependencies.listDirectory ?? resolveSpeciesListDirectory();
		const catalog = await loadInstalledSpeciesCatalog(dependencies);
		const current = await loadLists(listDirectory, catalog);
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
		const contents = Object.fromEntries(
			(Object.keys(LIST_FILES) as SpeciesListName[]).map((name) => {
				const known = serializeKnown([...effectiveLists[name]], catalog);
				const unresolved = current.parsed[name].unresolved.filter(
					(raw) => !removals.get(name)?.has(raw),
				);
				const lines = [...known, ...unresolved];
				return [name, lines.length ? `${lines.join("\n")}\n` : ""];
			}),
		) as Record<SpeciesListName, string>;
		await replaceAllLists(listDirectory, contents);
		return { revision: (await loadLists(listDirectory, catalog)).revision };
	});
}
