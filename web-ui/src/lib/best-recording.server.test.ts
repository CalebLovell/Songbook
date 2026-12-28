import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import {
	bestRecordings,
	clipWindows,
	quizRecordings,
} from "./best-recording.server.ts";

type Row = [
	date: string,
	time: string,
	comName: string,
	confidence: number | null,
	fileName: string,
];

function fixture(rows: Row[], onDisk: string[]) {
	const database = new DatabaseSync(":memory:");
	database.exec(
		"CREATE TABLE detections (Date TEXT, Time TEXT, Sci_Name TEXT, Com_Name TEXT, Confidence REAL, File_Name TEXT)",
	);
	const insert = database.prepare(
		"INSERT INTO detections VALUES (?, ?, ?, ?, ?, ?)",
	);
	const root = mkdtempSync(path.join(tmpdir(), "best-recording-"));
	for (const [date, time, comName, confidence, fileName] of rows) {
		insert.run(date, time, `${comName} sci`, comName, confidence, fileName);
		if (onDisk.includes(fileName)) {
			const dir = path.join(
				root,
				"By_Date",
				date,
				comName.replaceAll(" ", "_"),
			);
			mkdirSync(dir, { recursive: true });
			writeFileSync(path.join(dir, fileName), "");
		}
	}
	return { database, root };
}

test("picks each species' highest-confidence clip", () => {
	const { database, root } = fixture(
		[
			["2026-10-19", "12:00:00", "Blue Jay", 0.8, "recent.wav"],
			["2026-06-30", "06:00:00", "Blue Jay", 0.98, "best.wav"],
			["2026-07-01", "07:00:00", "House Finch", 0.7, "finch.wav"],
		],
		["recent.wav", "best.wav", "finch.wav"],
	);
	const best = bestRecordings(database, root);
	assert.equal(best.get("Blue Jay")?.fileName, "best.wav");
	assert.equal(best.get("House Finch")?.fileName, "finch.wav");
});

test("breaks a confidence tie toward the most recent clip", () => {
	const { database, root } = fixture(
		[
			["2026-06-30", "06:00:00", "Blue Jay", 0.9, "older.wav"],
			["2026-07-30", "06:00:00", "Blue Jay", 0.9, "newer.wav"],
		],
		["older.wav", "newer.wav"],
	);
	assert.equal(
		bestRecordings(database, root).get("Blue Jay")?.fileName,
		"newer.wav",
	);
});

test("falls back to the next-best clip still on disk", () => {
	const { database, root } = fixture(
		[
			["2026-06-30", "06:00:00", "Blue Jay", 0.98, "deleted.wav"],
			["2026-07-01", "06:00:00", "Blue Jay", 0.9, "runner-up.wav"],
			["2026-07-02", "06:00:00", "Blue Jay", 0.5, "weak.wav"],
		],
		["runner-up.wav", "weak.wav"],
	);
	assert.equal(
		bestRecordings(database, root).get("Blue Jay")?.fileName,
		"runner-up.wav",
	);
});

test("leaves out a species with nothing left on disk", () => {
	const { database, root } = fixture(
		[["2026-06-30", "06:00:00", "Blue Jay", 0.98, "deleted.wav"]],
		[],
	);
	assert.equal(bestRecordings(database, root).has("Blue Jay"), false);
});

test("narrows to one species when named", () => {
	const { database, root } = fixture(
		[
			["2026-06-30", "06:00:00", "Blue Jay", 0.98, "jay.wav"],
			["2026-06-30", "06:00:00", "House Finch", 0.9, "finch.wav"],
		],
		["jay.wav", "finch.wav"],
	);
	assert.deepEqual(
		[...bestRecordings(database, root, "Blue Jay").keys()],
		["Blue Jay"],
	);
});

test("finds the other detection windows that fall inside a clip", () => {
	const { database } = fixture(
		[
			["2026-06-30", "06:00:00", "Blue Jay", 0.98, "best.wav"],
			["2026-06-30", "06:00:03", "Blue Jay", 0.7, "next.wav"],
			["2026-06-30", "05:59:57", "House Finch", 0.8, "finch.wav"],
			["2026-06-30", "06:00:10", "House Finch", 0.8, "later.wav"],
			["2026-07-01", "06:00:00", "Carolina Wren", 0.9, "other-day.wav"],
		],
		[],
	);
	const windows = clipWindows(
		database,
		{ comName: "Blue Jay", date: "2026-06-30", time: "06:00:00" },
		6,
	);
	assert.deepEqual(
		[...windows].sort((a, b) => a.offsetSeconds - b.offsetSeconds),
		[
			{ comName: "House Finch", offsetSeconds: -3 },
			{ comName: "Blue Jay", offsetSeconds: 3 },
		],
	);
});

test("a quiz passes over a surer clip shared with another species", () => {
	const { database, root } = fixture(
		[
			["2026-06-30", "06:00:00", "Mourning Dove", 0.98, "shared.wav"],
			["2026-06-30", "06:00:03", "Gray Catbird", 0.9, "catbird.wav"],
			["2026-07-01", "06:00:00", "Mourning Dove", 0.8, "alone.wav"],
			["2026-07-01", "06:00:03", "Mourning Dove", 0.7, "again.wav"],
		],
		["shared.wav", "catbird.wav", "alone.wav", "again.wav"],
	);
	const clips = quizRecordings(database, root, 6, 0.65);
	assert.deepEqual(clips.map((clip) => clip.fileName).sort(), [
		"alone.wav",
		"catbird.wav",
	]);
});

test("a quiz never trades a sure clip for one below the minimum", () => {
	const { database, root } = fixture(
		[
			["2026-06-30", "06:00:00", "Mourning Dove", 0.98, "shared.wav"],
			["2026-06-30", "06:00:01", "Gray Catbird", 0.4, "catbird.wav"],
			["2026-07-01", "06:00:00", "Mourning Dove", 0.5, "unsure.wav"],
		],
		["shared.wav", "catbird.wav", "unsure.wav"],
	);
	assert.deepEqual(
		quizRecordings(database, root, 6, 0.65).map((clip) => clip.fileName),
		["shared.wav"],
	);
});
