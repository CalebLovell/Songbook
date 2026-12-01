import "@tanstack/react-start/server-only";

import { existsSync, readFileSync } from "node:fs";
import { copyFile, mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { audioUrlFor } from "~/lib/audio.ts";
import { CONFIDENT_MIN } from "~/lib/confidence.ts";
import {
	removeClipFile,
	resolveDetectionClipPath,
} from "~/lib/detection-file-path.server.ts";
import { HIGHLIGHT_THRESHOLDS } from "~/lib/highlight-thresholds.ts";
import { illustrationUrlFor } from "~/lib/illustrations.ts";
import {
	parseSpeciesCatalog,
	REVIEW_PAGE_SIZE,
	type ReviewSearch,
	recategorizedFileName,
	type SpeciesOption,
} from "~/lib/review-data.ts";
import { resolveSpeciesModelDirectory } from "~/lib/species-filter.server.ts";
import { type SpeciesLink, speciesLinkFor } from "~/lib/species-link.ts";

export type ReviewCandidate = {
	rowId: number;
	date: string;
	time: string;
	sciName: string;
	comName: string;
	confidence: number | null;
	fileName: string;
	lifetimeCount: number;
	audioUrl: string;
	audioAvailable: boolean;
	speciesLink: SpeciesLink | null;
	imageUrl: string | null;
};
export type ReviewPage = {
	page: number;
	pageSize: number;
	rareSpeciesMax: number;
	total: number;
	speciesTotal: number;
	hasAnyDetections: boolean;
	candidates: ReviewCandidate[];
};

type ReviewFileOperations = {
	copyFile: typeof copyFile;
	mkdir: typeof mkdir;
	rename: typeof rename;
	rm: typeof rm;
};

const defaultFileOperations: ReviewFileOperations = {
	copyFile,
	mkdir,
	rename,
	rm,
};

const CREATE_REVIEWS_TABLE = `CREATE TABLE IF NOT EXISTS reviews (
  Date TEXT NOT NULL,
  Time TEXT NOT NULL,
  Com_Name TEXT NOT NULL,
  File_Name TEXT NOT NULL,
  action TEXT NOT NULL,
  confidence REAL,
  reviewed_at TEXT NOT NULL,
  PRIMARY KEY (Date, Time, Com_Name, File_Name)
)`;

const REVIEW_MATCHES_DETECTION =
	"r.Date = d.Date AND r.Time = d.Time AND r.Com_Name = d.Com_Name AND r.File_Name = d.File_Name";

function ensureReviewsTable(database: DatabaseSync) {
	database.exec(CREATE_REVIEWS_TABLE);
}

function reviewsTableExists(database: DatabaseSync): boolean {
	return (
		database
			.prepare(
				"SELECT 1 AS present FROM sqlite_master WHERE type='table' AND name='reviews'",
			)
			.get() !== undefined
	);
}

function rareAndUnsure(reviewed: boolean): string {
	const unreviewed = reviewed
		? ` AND NOT EXISTS (SELECT 1 FROM reviews r WHERE ${REVIEW_MATCHES_DETECTION})`
		: "";
	return `SELECT d.rowid rowId, d.Date date, d.Time time, d.Sci_Name sciName, d.Com_Name comName, d.Confidence confidence, d.File_Name fileName, lifetime.lifetime_count lifetimeCount FROM detections d JOIN (SELECT Sci_Name, Com_Name, COUNT(*) lifetime_count FROM detections GROUP BY Sci_Name, Com_Name) lifetime ON lifetime.Sci_Name = d.Sci_Name AND lifetime.Com_Name = d.Com_Name WHERE lifetime.lifetime_count <= ? AND (d.Confidence IS NULL OR d.Confidence < ${CONFIDENT_MIN})${unreviewed}`;
}

type RawCandidate = {
	rowId: number;
	date: string;
	time: string;
	sciName: string;
	comName: string;
	confidence: number | null;
	fileName: string;
	lifetimeCount: number;
};

export function countReviewQueue(
	database: DatabaseSync,
	rareSpeciesMax = HIGHLIGHT_THRESHOLDS.rareMax,
): number {
	const queue = rareAndUnsure(reviewsTableExists(database));
	const row = database
		.prepare(`SELECT COUNT(*) AS n FROM (${queue})`)
		.get(rareSpeciesMax);
	return Number(row?.n ?? 0);
}

export function loadReviewPage(
	database: DatabaseSync,
	extractedRoot: string,
	search: ReviewSearch,
	rareSpeciesMax = HIGHLIGHT_THRESHOLDS.rareMax,
	pageSize = REVIEW_PAGE_SIZE,
): ReviewPage {
	const queue = rareAndUnsure(reviewsTableExists(database));
	const totals = database
		.prepare(
			`SELECT COUNT(*) AS n, COUNT(DISTINCT comName) AS species FROM (${queue})`,
		)
		.get(rareSpeciesMax);
	const total = Number(totals?.n ?? 0);
	const page = Math.min(search.page, Math.max(1, Math.ceil(total / pageSize)));
	const rows = database
		.prepare(
			`${queue} ORDER BY lifetimeCount ASC, comName ASC, confidence IS NOT NULL, confidence ASC, date DESC, time DESC LIMIT ? OFFSET ?`,
		)
		.all(rareSpeciesMax, pageSize, (page - 1) * pageSize) as RawCandidate[];
	return {
		page,
		pageSize,
		rareSpeciesMax,
		total,
		speciesTotal: Number(totals?.species ?? 0),
		hasAnyDetections:
			total > 0 ||
			database.prepare("SELECT 1 FROM detections LIMIT 1").get() !== undefined,
		candidates: rows.map((row) => {
			const clip = {
				date: row.date,
				commonName: row.comName,
				fileName: row.fileName,
			};
			const filePath = resolveDetectionClipPath(extractedRoot, clip);
			return {
				...row,
				audioUrl: audioUrlFor(row.date, row.comName, row.fileName),
				audioAvailable: filePath !== null && existsSync(filePath),
				speciesLink: speciesLinkFor(row.sciName),
				imageUrl: illustrationUrlFor(row.sciName),
			};
		}),
	};
}

export function loadSpeciesCatalog(labelsPath?: string): SpeciesOption[] {
	const configured = labelsPath ?? process.env.BIRDNET_LABELS_PATH;
	const jsonPath = path.join(
		resolveSpeciesModelDirectory(),
		"l18n/labels_en.json",
	);
	if (configured && existsSync(configured)) {
		const text = readFileSync(configured, "utf8");
		if (text.trimStart().startsWith("{")) return parseSpeciesCatalog(text);
		return text
			.split(/\r?\n/)
			.flatMap((line) => {
				const separator = line.indexOf("_");
				return separator > 0
					? [
							{
								sciName: line.slice(0, separator),
								comName: line.slice(separator + 1),
							},
						]
					: [];
			})
			.sort((a, b) => a.comName.localeCompare(b.comName));
	}
	return parseSpeciesCatalog(readFileSync(jsonPath, "utf8"));
}

function target(database: DatabaseSync, rowId: number) {
	if (!Number.isSafeInteger(rowId) || rowId < 1)
		throw new Error("Invalid detection");
	const row = database
		.prepare(
			"SELECT rowid rowId, Date date, Time time, Sci_Name sciName, Com_Name comName, Confidence confidence, File_Name fileName FROM detections WHERE rowid=?",
		)
		.get(rowId);
	if (!row) throw new Error("Detection not found");
	return row as {
		rowId: number;
		date: string;
		time: string;
		sciName: string;
		comName: string;
		confidence: number | null;
		fileName: string;
	};
}

type ReviewAction = "confirmed" | "recategorized" | "unsure";

type ReviewedRow = {
	date: string;
	time: string;
	comName: string;
	confidence: number | null;
	fileName: string;
};

function recordReview(
	database: DatabaseSync,
	row: ReviewedRow,
	action: ReviewAction,
) {
	ensureReviewsTable(database);
	database
		.prepare(
			"INSERT OR REPLACE INTO reviews (Date, Time, Com_Name, File_Name, action, confidence, reviewed_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
		)
		.run(
			row.date,
			row.time,
			row.comName,
			row.fileName,
			action,
			row.confidence,
			new Date().toISOString(),
		);
}

function forgetReview(database: DatabaseSync, row: ReviewedRow) {
	if (!reviewsTableExists(database)) return;
	database
		.prepare(
			"DELETE FROM reviews WHERE Date=? AND Time=? AND Com_Name=? AND File_Name=?",
		)
		.run(row.date, row.time, row.comName, row.fileName);
}

export function correctDetection(database: DatabaseSync, rowId: number) {
	recordReview(database, target(database, rowId), "confirmed");
}

export function markDetectionUnsure(database: DatabaseSync, rowId: number) {
	recordReview(database, target(database, rowId), "unsure");
}

export function unsureCountsBySpecies(
	database: DatabaseSync,
): Map<string, number> {
	if (!reviewsTableExists(database)) return new Map();
	const rows = database
		.prepare(
			`SELECT d.Com_Name comName, COUNT(*) n FROM reviews r JOIN detections d ON ${REVIEW_MATCHES_DETECTION} WHERE r.action = 'unsure' GROUP BY d.Com_Name`,
		)
		.all() as { comName: string; n: number }[];
	return new Map(rows.map((row) => [row.comName, Number(row.n)]));
}

export type ClipKey = {
	date: string;
	time: string;
	comName: string;
	fileName: string;
};

export function clipKey(clip: ClipKey): string {
	return `${clip.date}\u0000${clip.time}\u0000${clip.comName}\u0000${clip.fileName}`;
}

export function unsureClipKeys(
	database: DatabaseSync,
	clips: ClipKey[],
): Set<string> {
	const dates = [...new Set(clips.map((clip) => clip.date))];
	if (dates.length === 0 || !reviewsTableExists(database)) return new Set();
	const rows = database
		.prepare(
			`SELECT Date date, Time time, Com_Name comName, File_Name fileName FROM reviews WHERE action = 'unsure' AND Date IN (${dates.map(() => "?").join(", ")})`,
		)
		.all(...dates) as ClipKey[];
	return new Set(rows.map(clipKey));
}

export async function recategorizeDetection(
	database: DatabaseSync,
	extractedRoot: string,
	rowId: number,
	species: SpeciesOption,
	catalog: SpeciesOption[],
	files: ReviewFileOperations = defaultFileOperations,
) {
	if (
		!catalog.some(
			(item) =>
				item.sciName === species.sciName && item.comName === species.comName,
		)
	)
		throw new Error("Unsupported species");
	const row = target(database, rowId);
	const fileName = recategorizedFileName(
		row.fileName,
		row.comName,
		species.comName,
	);
	if (!fileName)
		throw new Error("Recording filename cannot be recategorized safely");
	const oldPath = resolveDetectionClipPath(extractedRoot, {
		date: row.date,
		commonName: row.comName,
		fileName: row.fileName,
	});
	const newPath = resolveDetectionClipPath(extractedRoot, {
		date: row.date,
		commonName: species.comName,
		fileName,
	});
	if (!oldPath || !newPath || !existsSync(oldPath))
		throw new Error("Recording audio is unavailable");
	if (existsSync(newPath))
		throw new Error("Replacement recording already exists");
	const references = Number(
		database
			.prepare(
				"SELECT COUNT(*) n FROM detections WHERE Date=? AND Com_Name=? AND File_Name=?",
			)
			.get(row.date, row.comName, row.fileName)?.n ?? 0,
	);
	const shared = references > 1;
	let audioPlaced = false;
	await files.mkdir(path.dirname(newPath), { recursive: true });
	try {
		if (shared) await files.copyFile(oldPath, newPath);
		else await files.rename(oldPath, newPath);
		audioPlaced = true;
		const result = database
			.prepare(
				"UPDATE detections SET Sci_Name=?, Com_Name=?, File_Name=? WHERE rowid=?",
			)
			.run(species.sciName, species.comName, fileName, rowId);
		if (result.changes !== 1) throw new Error("Detection was not updated");
		forgetReview(database, row);
		recordReview(
			database,
			{ ...row, comName: species.comName, fileName },
			"recategorized",
		);
	} catch (error) {
		if (audioPlaced)
			try {
				if (shared) await files.rm(newPath, { force: true });
				else await files.rename(newPath, oldPath);
			} catch (rollbackError) {
				throw new AggregateError(
					[error, rollbackError],
					"Recategorization failed and the recording could not be restored",
				);
			}
		throw error;
	}
}

export async function deleteDetectionDirectly(
	database: DatabaseSync,
	extractedRoot: string,
	rowId: number,
) {
	const row = target(database, rowId);
	const result = database
		.prepare("DELETE FROM detections WHERE rowid=?")
		.run(rowId);
	forgetReview(database, row);
	const references = Number(
		database
			.prepare(
				"SELECT COUNT(*) n FROM detections WHERE Date=? AND Com_Name=? AND File_Name=?",
			)
			.get(row.date, row.comName, row.fileName)?.n ?? 0,
	);
	let deletedFiles = 0,
		missingFiles = 0,
		failedFiles = 0;
	if (references === 0) {
		const outcome = await removeClipFile(extractedRoot, {
			date: row.date,
			commonName: row.comName,
			fileName: row.fileName,
		});
		if (outcome === "deleted") deletedFiles++;
		else if (outcome === "missing") missingFiles++;
		else failedFiles++;
	}
	return {
		deletedRecords: Number(result.changes),
		deletedFiles,
		missingFiles,
		failedFiles,
	};
}
