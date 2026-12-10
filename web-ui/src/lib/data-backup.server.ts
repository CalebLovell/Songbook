import "@tanstack/react-start/server-only";

import { createHash, randomUUID } from "node:crypto";
import type { Dirent } from "node:fs";
import { mkdir, open, readdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { pipeline } from "node:stream/promises";
import tar from "tar-stream";

import { openDetectionsDatabase } from "~/db/open.server.ts";

import { extractedDir } from "./audio.server.ts";
import {
	BACKUP_FORMAT,
	BACKUP_FORMAT_VERSION,
	type BackupChecksums,
	type BackupManifest,
	type BackupSettings,
	backupSettingsSchema,
	CHECKSUMS_PATH,
	CLIPS_DIR,
	DATABASE_PATH,
	type DataSummary,
	MANIFEST_PATH,
	SETTINGS_PATH,
	SPECIES_LIST_FILES,
	SPECIES_LISTS_DIR,
} from "./data-backup-format.ts";
import { currentTimezone } from "./settings.server.ts";
import {
	readSettingsPageValues,
	resolveSettingsPath,
} from "./settings-config.server.ts";
import { resolveSpeciesListDirectory } from "./species-filter.server.ts";

export type DataPaths = {
	databasePath: string;
	extractedDir: string;
	settingsPath: string;
	speciesListDir: string;
	workDir: string;
	timezone?: string;
};

export function stationDataPaths(): DataPaths {
	const extracted = extractedDir();
	return {
		databasePath: path.resolve(
			process.env.BIRDNET_DB_PATH ?? "../scripts/birds.db",
		),
		extractedDir: extracted,
		settingsPath: resolveSettingsPath(),
		speciesListDir: resolveSpeciesListDirectory(),
		workDir: path.join(path.dirname(extracted), "Songbook-data"),
	};
}

export function snapshotDatabase(databasePath: string, destination: string) {
	const database = openDetectionsDatabase(databasePath, { readOnly: true });
	try {
		database.prepare("VACUUM INTO ?").run(destination);
	} finally {
		database.close();
	}
}

export async function readBackupSettings(
	paths: DataPaths,
): Promise<BackupSettings> {
	const values = await readSettingsPageValues(
		paths.settingsPath,
		paths.timezone ?? (await currentTimezone()),
	);
	return backupSettingsSchema.parse(values);
}

async function directoryEntries(directory: string): Promise<Dirent[]> {
	try {
		const entries = await readdir(directory, { withFileTypes: true });
		return entries.sort((a, b) => a.name.localeCompare(b.name));
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
		throw error;
	}
}

export async function* clipFiles(
	extracted: string,
): AsyncGenerator<{ archivePath: string; filePath: string }> {
	const byDate = path.join(extracted, "By_Date");
	for (const date of await directoryEntries(byDate)) {
		if (!date.isDirectory() || !/^\d{4}-\d{2}-\d{2}$/.test(date.name)) continue;
		const dateDir = path.join(byDate, date.name);
		for (const species of await directoryEntries(dateDir)) {
			if (!species.isDirectory()) continue;
			const speciesDir = path.join(dateDir, species.name);
			for (const file of await directoryEntries(speciesDir)) {
				if (!file.isFile()) continue;
				yield {
					archivePath: `${CLIPS_DIR}/${date.name}/${species.name}/${file.name}`,
					filePath: path.join(speciesDir, file.name),
				};
			}
		}
	}
}

const BLOCK = 512;
const END_OF_ARCHIVE = 2 * BLOCK;
const ZERO_CHUNK = Buffer.alloc(64 * BLOCK);

type PlannedEntry = { name: string; bytes: number } & (
	| { data: Buffer }
	| { filePath: string; size: number }
);

type BackupPlan = {
	entries: PlannedEntry[];
	checksumsLength: number;
	size: number;
};

function paddedToBlock(size: number) {
	return Math.ceil(size / BLOCK) * BLOCK;
}

// A plain ASCII name up to 100 characters fits one ustar header. Anything
// else gets packed for real, so the count matches what tar-stream writes.
async function headerBytes(name: string) {
	if (/^[\x20-\x7e]{1,100}$/.test(name)) return BLOCK;
	const pack = tar.pack();
	pack.entry({ name }, Buffer.alloc(0));
	pack.finalize();
	return (await buffer(pack)).length - END_OF_ARCHIVE;
}

async function plannedEntry(
	name: string,
	source: { data: Buffer } | { filePath: string; size: number },
): Promise<PlannedEntry> {
	const size = "data" in source ? source.data.length : source.size;
	return {
		name,
		bytes: (await headerBytes(name)) + paddedToBlock(size),
		...source,
	};
}

function entrySize(entry: PlannedEntry) {
	return "data" in entry ? entry.data.length : entry.size;
}

async function planBackup(
	paths: DataPaths,
	includeClips: boolean,
	snapshotPath: string,
): Promise<BackupPlan> {
	snapshotDatabase(paths.databasePath, snapshotPath);
	const settings = await readBackupSettings(paths);
	const manifest: BackupManifest = {
		format: BACKUP_FORMAT,
		formatVersion: BACKUP_FORMAT_VERSION,
		createdAt: new Date().toISOString(),
		stationName: settings.station.siteName,
		includesClips: includeClips,
	};
	const entries = [
		await plannedEntry(MANIFEST_PATH, {
			data: Buffer.from(JSON.stringify(manifest, null, "\t")),
		}),
		await plannedEntry(SETTINGS_PATH, {
			data: Buffer.from(JSON.stringify(settings, null, "\t")),
		}),
		await plannedEntry(DATABASE_PATH, {
			filePath: snapshotPath,
			size: (await stat(snapshotPath)).size,
		}),
	];
	for (const file of SPECIES_LIST_FILES) {
		let data: Buffer;
		try {
			data = await readFile(path.join(paths.speciesListDir, file));
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
			throw error;
		}
		entries.push(await plannedEntry(`${SPECIES_LISTS_DIR}/${file}`, { data }));
	}
	if (includeClips) {
		for await (const clip of clipFiles(paths.extractedDir)) {
			let size: number;
			try {
				size = (await stat(clip.filePath)).size;
			} catch {
				continue;
			}
			entries.push(
				await plannedEntry(clip.archivePath, { filePath: clip.filePath, size }),
			);
		}
	}
	const placeholder = "0".repeat(64);
	const checksumsLength = Buffer.byteLength(
		JSON.stringify(
			Object.fromEntries(
				entries.map((entry) => [
					entry.name,
					{ size: entrySize(entry), sha256: placeholder },
				]),
			),
		),
	);
	let size =
		(await headerBytes(CHECKSUMS_PATH)) +
		paddedToBlock(checksumsLength) +
		END_OF_ARCHIVE;
	for (const entry of entries) size += entry.bytes;
	return { entries, checksumsLength, size };
}

function addBuffer(
	pack: tar.Pack,
	checksums: BackupChecksums,
	name: string,
	data: Buffer,
) {
	checksums[name] = {
		size: data.length,
		sha256: createHash("sha256").update(data).digest("hex"),
	};
	return new Promise<void>((resolve, reject) => {
		pack.entry({ name, size: data.length, mtime: new Date() }, data, (error) =>
			error ? reject(error) : resolve(),
		);
	});
}

// Streams a file at the size the plan promised. A file that has gone or
// changed size since is left out, and false tells the caller to make up its
// bytes at the end.
async function addFile(
	pack: tar.Pack,
	checksums: BackupChecksums,
	name: string,
	filePath: string,
	plannedSize: number,
) {
	let handle: Awaited<ReturnType<typeof open>>;
	try {
		handle = await open(filePath, "r");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
		throw error;
	}
	try {
		const info = await handle.stat();
		if (info.size !== plannedSize) return false;
		const hash = createHash("sha256");
		let entryDone: () => void = () => {};
		let entryFailed: (error: Error) => void = () => {};
		const finished = new Promise<void>((resolve, reject) => {
			entryDone = resolve;
			entryFailed = reject;
		});
		const entry = pack.entry(
			{ name, size: info.size, mtime: info.mtime },
			(error) => (error ? entryFailed(error) : entryDone()),
		);
		await Promise.all([
			pipeline(
				handle.createReadStream({ autoClose: false }),
				async function* (source) {
					for await (const chunk of source) {
						hash.update(chunk as Buffer);
						yield chunk;
					}
				},
				entry,
			),
			finished,
		]);
		checksums[name] = { size: info.size, sha256: hash.digest("hex") };
		return true;
	} finally {
		await handle.close();
	}
}

// Writes the planned entries and returns how many bytes were left out, so
// the download can still end at exactly the size it promised.
async function writeBackup(
	pack: tar.Pack,
	plan: BackupPlan,
	snapshotPath: string,
	stopped: () => boolean,
) {
	const checksums: BackupChecksums = {};
	let leftOut = 0;
	for (const entry of plan.entries) {
		if (stopped()) throw new Error("Backup download stopped");
		if ("data" in entry) {
			await addBuffer(pack, checksums, entry.name, entry.data);
			continue;
		}
		const added = await addFile(
			pack,
			checksums,
			entry.name,
			entry.filePath,
			entry.size,
		);
		if (!added) leftOut += entry.bytes;
		if (entry.filePath === snapshotPath)
			await rm(snapshotPath, { force: true });
	}
	// Left-out files shorten the checksum list: spaces keep it the planned
	// length, and JSON ignores them.
	const list = Buffer.from(JSON.stringify(checksums));
	await addBuffer(
		pack,
		{},
		CHECKSUMS_PATH,
		Buffer.concat([
			list,
			Buffer.alloc(plan.checksumsLength - list.length, " "),
		]),
	);
	pack.finalize();
	return leftOut;
}

// Empty blocks after the end of the archive: tar readers skip them.
function* zeroBlocks(bytes: number) {
	for (let left = bytes; left > 0; left -= ZERO_CHUNK.length)
		yield left >= ZERO_CHUNK.length ? ZERO_CHUNK : ZERO_CHUNK.subarray(0, left);
}

// Snapshots the database and sizes every file before the first byte goes
// out, so the download can say its exact size and the browser can show
// progress and time left.
export async function createBackup(
	paths: DataPaths,
	includeClips: boolean,
): Promise<{ size: number; stream: Readable }> {
	await mkdir(paths.workDir, { recursive: true });
	const snapshotPath = path.join(paths.workDir, `backup-${randomUUID()}.db`);
	let plan: BackupPlan;
	try {
		plan = await planBackup(paths, includeClips, snapshotPath);
	} catch (error) {
		await rm(snapshotPath, { force: true });
		throw error;
	}
	const pack = tar.pack();
	let stopped = false;
	const writing = writeBackup(pack, plan, snapshotPath, () => stopped);
	writing.catch((error) => {
		if (!stopped) console.error("[data] backup failed:", error);
		pack.destroy(error as Error);
	});
	const removeSnapshot = () =>
		rm(snapshotPath, { force: true }).catch(() => {});
	const cleanUp = () => {
		removeSnapshot();
		writing.catch(() => {}).finally(removeSnapshot);
	};
	async function* chunks() {
		try {
			yield* pack;
			yield* zeroBlocks(await writing);
		} finally {
			stopped = true;
			pack.destroy();
			cleanUp();
		}
	}
	return { size: plan.size, stream: Readable.from(chunks()) };
}

export function readDetectionFigures(databasePath: string) {
	const database = openDetectionsDatabase(databasePath, { readOnly: true });
	try {
		const totals = database
			.prepare(
				"SELECT COUNT(*) AS detections, MIN(Date) AS firstDate, MAX(Date) AS lastDate FROM detections",
			)
			.get() as {
			detections: number;
			firstDate: string | null;
			lastDate: string | null;
		};
		const species = database
			.prepare(
				"SELECT Sci_Name AS sciName, MIN(Com_Name) AS comName FROM detections GROUP BY Sci_Name ORDER BY comName",
			)
			.all() as { sciName: string; comName: string }[];
		return { ...totals, species };
	} finally {
		database.close();
	}
}

export async function readClipTotals(extracted: string) {
	let clipFileCount = 0;
	let clipBytes = 0;
	for await (const clip of clipFiles(extracted)) {
		try {
			const info = await stat(clip.filePath);
			clipFileCount += 1;
			clipBytes += info.size;
		} catch {}
	}
	return { clipFiles: clipFileCount, clipBytes };
}

export async function readJsonFile(filePath: string): Promise<unknown> {
	return JSON.parse(await readFile(filePath, "utf8"));
}

export async function readStationFigures(
	paths: DataPaths,
): Promise<Omit<DataSummary, "safetyCopy" | "staged">> {
	const figures = readDetectionFigures(paths.databasePath);
	const [info, clips] = await Promise.all([
		stat(paths.databasePath),
		readClipTotals(paths.extractedDir),
	]);
	return { ...figures, ...clips, databaseBytes: info.size };
}
