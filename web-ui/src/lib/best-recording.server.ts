import { existsSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";

import { type ClipWindow, clipReachSeconds } from "~/lib/clip-marks.ts";
import { resolveDetectionClipPath } from "~/lib/detection-file-path.server.ts";

const CANDIDATE_CLIPS_PER_SPECIES = 10;
// Other birds share many clips, so a quiz looks further down for one alone.
const QUIZ_CANDIDATES_PER_SPECIES = 30;

export type BestRecording = {
	comName: string;
	sciName: string;
	date: string;
	time: string;
	confidence: number | null;
	fileName: string;
};

function candidateClips(
	database: DatabaseSync,
	limit: number,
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
			.all(comName, limit) as BestRecording[];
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
		.all(limit) as BestRecording[];
}

function isOnDisk(clipsRoot: string, clip: BestRecording): boolean {
	const filePath = resolveDetectionClipPath(clipsRoot, {
		date: clip.date,
		commonName: clip.comName,
		fileName: clip.fileName,
	});
	return filePath !== null && existsSync(filePath);
}

export function bestRecordings(
	database: DatabaseSync,
	clipsRoot: string,
	comName?: string,
): Map<string, BestRecording> {
	const best = new Map<string, BestRecording>();
	for (const clip of candidateClips(
		database,
		CANDIDATE_CLIPS_PER_SPECIES,
		comName,
	)) {
		if (best.has(clip.comName)) continue;
		if (isOnDisk(clipsRoot, clip)) best.set(clip.comName, clip);
	}
	return best;
}

/**
 * Each species' surest clip in which no other species was detected, so a quiz
 * never plays a faint dove under a loud catbird. A species always heard with
 * others keeps its surest clip.
 */
export function quizRecordings(
	database: DatabaseSync,
	clipsRoot: string,
	extractionSeconds: number,
	minimumConfidence: number,
): BestRecording[] {
	const surest = new Map<string, BestRecording>();
	const alone = new Map<string, BestRecording>();
	for (const clip of candidateClips(database, QUIZ_CANDIDATES_PER_SPECIES)) {
		if (alone.has(clip.comName)) continue;
		if ((clip.confidence ?? 0) < minimumConfidence) continue;
		if (!isOnDisk(clipsRoot, clip)) continue;
		if (!surest.has(clip.comName)) surest.set(clip.comName, clip);
		const isShared = clipWindows(database, clip, extractionSeconds).some(
			(window) => window.comName !== clip.comName,
		);
		if (!isShared) alone.set(clip.comName, clip);
	}
	return [...surest].map(([comName, clip]) => alone.get(comName) ?? clip);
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
