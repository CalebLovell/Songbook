import "@tanstack/react-start/server-only";

import { homedir } from "node:os";
import path from "node:path";

// Where the station keeps its files. songbook-web.service sets every
// SONGBOOK_* variable; the defaults are an install's own paths, except the
// model folder, which in dev is this checkout's station/model.

export function stationDataDir(): string {
	return path.resolve(
		process.env.SONGBOOK_DATA_DIR ?? path.join(homedir(), "songbook-data"),
	);
}

export function stationDatabasePath(): string {
	return path.resolve(
		process.env.SONGBOOK_DB_PATH ?? path.join(stationDataDir(), "songbook.db"),
	);
}

export function clipsDir(): string {
	return path.join(stationDataDir(), "clips");
}

export function incomingDir(): string {
	return path.join(stationDataDir(), "incoming");
}

export function backupsDir(): string {
	return path.join(stationDataDir(), "backups");
}

export function listsDir(): string {
	return path.resolve(
		process.env.SONGBOOK_LISTS_DIR ?? path.join(stationDataDir(), "lists"),
	);
}

export function modelDir(): string {
	return path.resolve(process.env.SONGBOOK_MODEL_DIR ?? "../station/model");
}

export function labelsPath(): string {
	return path.resolve(
		process.env.SONGBOOK_LABELS_PATH ?? path.join(modelDir(), "labels.txt"),
	);
}

/** Which non-bird classes form each species group (V3 models only). */
export function speciesGroupsPath(): string {
	return path.join(modelDir(), "species_groups.json");
}

export function pythonPath(): string {
	return (
		process.env.SONGBOOK_PYTHON ??
		path.join(homedir(), "songbook", ".venv", "bin", "python")
	);
}

/** The updater's folder, or undefined when this web UI isn't managed by it. */
export function updateDir(): string | undefined {
	return process.env.SONGBOOK_UPDATE_DIR || undefined;
}

/** Dev sets this so saves never restart services or change the time zone. */
export function skipSystemActions(): boolean {
	return process.env.SONGBOOK_SKIP_SYSTEM_ACTIONS === "1";
}
