import { existsSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";

import { commonNameSafe } from "~/lib/audio.ts";
import { type ClipWindow, clipReachSeconds } from "~/lib/clip-marks.ts";
import { resolveDetectionClipPath } from "~/lib/detection-file-path.server.ts";

const CANDIDATE_CLIPS_PER_SPECIES = 10;

export const VOICE_SCORE_LIMIT = 0.1;

export type BestRecording = {
	comName: string;
	sciName: string;
	date: string;
	time: string;
	confidence: number | null;
	fileName: string;
};

type PublicCandidate = BestRecording & { voiceScore: number | null };

export type PublicRecordings = {
	recordings: Map<string, BestRecording>;
	unchecked: BestRecording[];
};

const CREATE_VOICE_CHECKS_TABLE = `CREATE TABLE IF NOT EXISTS voice_checks (
  Date TEXT NOT NULL,
  File_Name TEXT NOT NULL,
  voice_score REAL NOT NULL,
  checked_at TEXT NOT NULL,
  PRIMARY KEY (Date, File_Name)
)`;

function candidateClips(
	database: DatabaseSync,
	comName?: string,
): BestRecording[] {
	if (comName !== undefined) {
		return database
			.prepare(`
				SELECT
					Com_Name AS comName,
					Sci_Name AS sciName,
					Date AS date,
					Time AS time,
					Confidence AS confidence,
					File_Name AS fileName
				FROM detections
				WHERE Com_Name = ?
				ORDER BY Confidence DESC, Date DESC, Time DESC
				LIMIT ?
			`)
			.all(comName, CANDIDATE_CLIPS_PER_SPECIES) as BestRecording[];
	}
	return database
		.prepare(`
			SELECT comName, sciName, date, time, confidence, fileName
			FROM (
				SELECT
					Com_Name AS comName,
					Sci_Name AS sciName,
					Date AS date,
					Time AS time,
					Confidence AS confidence,
					File_Name AS fileName,
					ROW_NUMBER() OVER (PARTITION BY Com_Name ORDER BY Confidence DESC, Date DESC, Time DESC) AS rn
				FROM detections
			)
			WHERE rn <= ?
			ORDER BY comName, rn
		`)
		.all(CANDIDATE_CLIPS_PER_SPECIES) as BestRecording[];
}

function isOnDisk(extractedRoot: string, clip: BestRecording): boolean {
	const filePath = resolveDetectionClipPath(extractedRoot, {
		date: clip.date,
		commonName: clip.comName,
		fileName: clip.fileName,
	});
	return filePath !== null && existsSync(filePath);
}

export function bestRecordings(
	database: DatabaseSync,
	extractedRoot: string,
	comName?: string,
): Map<string, BestRecording> {
	const best = new Map<string, BestRecording>();
	for (const clip of candidateClips(database, comName)) {
		if (best.has(clip.comName)) continue;
		if (isOnDisk(extractedRoot, clip)) best.set(clip.comName, clip);
	}
	return best;
}

const TIME_ROUNDING_SECONDS = 1;
const MAX_CLIP_WINDOWS = 40;

export function clipWindows(
	database: DatabaseSync,
	clip: { comName: string; date: string; time: string },
	extractionSeconds: number,
): ClipWindow[] {
	const at = secondsOfDay(clip.time);
	if (at === null) return [];
	const reach = clipReachSeconds(extractionSeconds) + TIME_ROUNDING_SECONDS;
	const rows = database
		.prepare(`
			SELECT Com_Name AS comName, Time AS time
			FROM detections
			WHERE Date = ? AND Time BETWEEN ? AND ?
			ORDER BY Confidence DESC
			LIMIT ?
		`)
		.all(
			clip.date,
			clockOf(Math.max(0, Math.floor(at - reach))),
			clockOf(Math.min(86_399, Math.ceil(at + reach))),
			MAX_CLIP_WINDOWS,
		) as { comName: string; time: string }[];
	return rows.flatMap((row) => {
		const seconds = secondsOfDay(row.time);
		if (seconds === null) return [];
		const offsetSeconds = seconds - at;
		if (offsetSeconds === 0 && row.comName === clip.comName) return [];
		return [{ comName: row.comName, offsetSeconds }];
	});
}

function secondsOfDay(time: string): number | null {
	const match = /^(\d{2}):(\d{2}):(\d{2})/.exec(time);
	if (!match) return null;
	return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

function clockOf(seconds: number): string {
	return [
		Math.floor(seconds / 3600),
		Math.floor(seconds / 60) % 60,
		seconds % 60,
	]
		.map((part) => String(part).padStart(2, "0"))
		.join(":");
}

function voiceChecksTableExists(database: DatabaseSync): boolean {
	return (
		database
			.prepare(
				"SELECT 1 AS present FROM sqlite_master WHERE type='table' AND name='voice_checks'",
			)
			.get() !== undefined
	);
}

function publicCandidates(
	database: DatabaseSync,
	comName?: string,
): PublicCandidate[] {
	if (!voiceChecksTableExists(database)) {
		return candidateClips(database, comName).map((clip) => ({
			...clip,
			voiceScore: null,
		}));
	}
	// The unary + drops d.Date's DATE affinity, which otherwise stops this join
	// using voice_checks' primary key and rescans that table for every detection.
	const checkedDetections = `
		detections d
		LEFT JOIN voice_checks v ON v.Date = +d.Date AND v.File_Name = d.File_Name
		WHERE (v.voice_score IS NULL OR v.voice_score <= ?)
	`;
	if (comName !== undefined) {
		return database
			.prepare(`
				SELECT
					d.Com_Name AS comName,
					d.Sci_Name AS sciName,
					d.Date AS date,
					d.Time AS time,
					d.Confidence AS confidence,
					d.File_Name AS fileName,
					v.voice_score AS voiceScore
				FROM ${checkedDetections}
				AND d.Com_Name = ?
				ORDER BY d.Confidence DESC, d.Date DESC, d.Time DESC
				LIMIT ?
			`)
			.all(
				VOICE_SCORE_LIMIT,
				comName,
				CANDIDATE_CLIPS_PER_SPECIES,
			) as PublicCandidate[];
	}
	return database
		.prepare(`
			SELECT comName, sciName, date, time, confidence, fileName, voiceScore
			FROM (
				SELECT
					d.Com_Name AS comName,
					d.Sci_Name AS sciName,
					d.Date AS date,
					d.Time AS time,
					d.Confidence AS confidence,
					d.File_Name AS fileName,
					v.voice_score AS voiceScore,
					ROW_NUMBER() OVER (PARTITION BY d.Com_Name ORDER BY d.Confidence DESC, d.Date DESC, d.Time DESC) AS rn
				FROM ${checkedDetections}
			)
			WHERE rn <= ?
			ORDER BY comName, rn
		`)
		.all(VOICE_SCORE_LIMIT, CANDIDATE_CLIPS_PER_SPECIES) as PublicCandidate[];
}

export function publicRecordings(
	database: DatabaseSync,
	extractedRoot: string,
	comName?: string,
): PublicRecordings {
	const recordings = new Map<string, BestRecording>();
	const nextToCheck = new Map<string, BestRecording>();
	for (const { voiceScore, ...clip } of publicCandidates(database, comName)) {
		if (recordings.has(clip.comName)) continue;
		if (!isOnDisk(extractedRoot, clip)) continue;
		if (voiceScore !== null) {
			recordings.set(clip.comName, clip);
		} else if (!nextToCheck.has(clip.comName)) {
			nextToCheck.set(clip.comName, clip);
		}
	}
	return { recordings, unchecked: [...nextToCheck.values()] };
}

export function voiceFilteredSpecies(
	database: DatabaseSync,
	extractedRoot: string,
	{ recordings, unchecked }: PublicRecordings,
	comName?: string,
): Set<string> {
	if (!voiceChecksTableExists(database)) return new Set();
	const waiting = new Set(unchecked.map((clip) => clip.comName));
	const speciesFilter = comName === undefined ? "" : "AND d.Com_Name = ?";
	const voiced = database
		.prepare(`
			SELECT
				d.Com_Name AS comName,
				d.Sci_Name AS sciName,
				d.Date AS date,
				d.Time AS time,
				d.Confidence AS confidence,
				d.File_Name AS fileName
			FROM detections d
			JOIN voice_checks v ON v.Date = +d.Date AND v.File_Name = d.File_Name
			WHERE v.voice_score > ? ${speciesFilter}
		`)
		.all(
			...(comName === undefined
				? [VOICE_SCORE_LIMIT]
				: [VOICE_SCORE_LIMIT, comName]),
		) as BestRecording[];
	const filtered = new Set<string>();
	for (const clip of voiced) {
		if (filtered.has(clip.comName)) continue;
		if (recordings.has(clip.comName) || waiting.has(clip.comName)) continue;
		if (isOnDisk(extractedRoot, clip)) filtered.add(clip.comName);
	}
	return filtered;
}

export function isPublicRecording(
	database: DatabaseSync,
	extractedRoot: string,
	clip: { date: string; speciesDir: string; fileName: string },
): boolean {
	const rows = database
		.prepare(
			"SELECT DISTINCT Com_Name AS comName FROM detections WHERE Date = ? AND File_Name = ?",
		)
		.all(clip.date, clip.fileName) as { comName: string }[];
	return rows.some(({ comName }) => {
		if (commonNameSafe(comName) !== clip.speciesDir) return false;
		const { recordings } = publicRecordings(database, extractedRoot, comName);
		const recording = recordings.get(comName);
		return (
			recording?.date === clip.date && recording.fileName === clip.fileName
		);
	});
}

export function saveVoiceCheck(
	database: DatabaseSync,
	clip: Pick<BestRecording, "date" | "fileName">,
	voiceScore: number,
	checkedAt: string,
): void {
	database.exec(CREATE_VOICE_CHECKS_TABLE);
	database
		.prepare(
			"INSERT OR REPLACE INTO voice_checks (Date, File_Name, voice_score, checked_at) VALUES (?, ?, ?, ?)",
		)
		.run(clip.date, clip.fileName, voiceScore, checkedAt);
}

export async function checkUncheckedRecordings(
	database: DatabaseSync,
	extractedRoot: string,
	scoreClip: (clip: BestRecording) => Promise<number>,
	firstUnchecked: BestRecording[] = publicRecordings(
		database,
		extractedRoot,
	).unchecked,
	now: () => Date = () => new Date(),
): Promise<void> {
	let unchecked = firstUnchecked;
	while (unchecked.length > 0) {
		for (const clip of unchecked) {
			const voiceScore = await scoreClip(clip);
			saveVoiceCheck(database, clip, voiceScore, now().toISOString());
		}
		unchecked = publicRecordings(database, extractedRoot).unchecked;
	}
}
