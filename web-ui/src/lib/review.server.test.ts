import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
	clipKey,
	correctDetection,
	deleteDetectionDirectly,
	loadReviewPage,
	markDetectionUnsure,
	recategorizeDetection,
	unsureClipKeys,
} from "./review.server.ts";

function fixture() {
	const database = new DatabaseSync(":memory:");
	database.exec(
		"CREATE TABLE detections (Date TEXT, Time TEXT, Sci_Name TEXT, Com_Name TEXT, Confidence REAL, File_Name TEXT)",
	);
	const insert = database.prepare(
		"INSERT INTO detections VALUES (?, ?, ?, ?, ?, ?)",
	);
	insert.run(
		"2026-07-27",
		"06:00",
		"Piranga olivacea",
		"Scarlet Tanager",
		0.4,
		"Scarlet_Tanager-40-2026-07-27-songbook-06-00-00.mp3",
	);
	insert.run(
		"2026-07-26",
		"06:00",
		"Cyanocitta cristata",
		"Blue Jay",
		0.2,
		"Blue_Jay-20-2026-07-26-songbook-06-00-00.mp3",
	);
	insert.run(
		"2026-07-25",
		"06:00",
		"Cyanocitta cristata",
		"Blue Jay",
		1,
		"Blue_Jay-100-2026-07-25-songbook-06-00-00.mp3",
	);
	return database;
}

function bandedFixture() {
	const database = new DatabaseSync(":memory:");
	database.exec(
		"CREATE TABLE detections (Date TEXT, Time TEXT, Sci_Name TEXT, Com_Name TEXT, Confidence REAL, File_Name TEXT)",
	);
	const insert = database.prepare(
		"INSERT INTO detections VALUES (?, ?, ?, ?, ?, ?)",
	);
	const species: [string, string, number][] = [
		["Bombycilla cedrorum", "Cedar Waxwing", 1],
		["Gavia immer", "Common Loon", 2],
		["Strix varia", "Barred Owl", 3],
		["Junco hyemalis", "Dark-eyed Junco", 10],
		["Cyanocitta cristata", "Blue Jay", 20],
		["Turdus migratorius", "American Robin", 30],
	];
	for (const [sciName, comName, total] of species)
		for (let i = 0; i < total; i++)
			insert.run(
				"2026-07-27",
				"06:00",
				sciName,
				comName,
				0.7,
				`${comName.replaceAll(" ", "_")}-${i}.mp3`,
			);
	return database;
}

test("the queue holds only rarely heard species, rarest first", async () => {
	const database = bandedFixture();
	const root = await mkdtemp(path.join(tmpdir(), "songbook-review-rare-"));
	const audio = path.join(root, "By_Date", "2026-07-27", "Cedar_Waxwing");
	mkdirSync(audio, { recursive: true });
	writeFileSync(path.join(audio, "Cedar_Waxwing-0.mp3"), "audio");
	const page = loadReviewPage(database, root, { page: 1 }, 9, 50);
	assert.deepEqual(
		[...new Set(page.candidates.map((row) => row.comName))],
		["Cedar Waxwing", "Common Loon", "Barred Owl"],
	);
	assert.equal(page.total, 6);
	assert.equal(page.speciesTotal, 3);
	assert.equal(page.candidates[0]?.comName, "Cedar Waxwing");
	assert.equal(page.candidates[0]?.audioAvailable, true);
	database.close();
});

test("the queue pages in order, and a page past the end falls back", async () => {
	const database = bandedFixture();
	const root = await mkdtemp(path.join(tmpdir(), "songbook-review-paged-"));
	const all = loadReviewPage(database, root, { page: 1 }, 9, 50);
	const second = loadReviewPage(database, root, { page: 2 }, 9, 4);
	assert.equal(second.page, 2);
	assert.equal(second.total, 6);
	assert.deepEqual(
		second.candidates.map((row) => row.rowId),
		all.candidates.slice(4).map((row) => row.rowId),
	);
	assert.equal(loadReviewPage(database, root, { page: 9 }, 9, 4).page, 2);
	database.close();
});

test("an empty queue says whether the station has recorded anything", async () => {
	const database = bandedFixture();
	const root = await mkdtemp(path.join(tmpdir(), "songbook-review-empty-"));
	const nothingQueued = loadReviewPage(database, root, { page: 1 }, 0, 50);
	assert.equal(nothingQueued.total, 0);
	assert.equal(nothingQueued.hasAnyDetections, true);
	database.exec("DELETE FROM detections");
	assert.equal(
		loadReviewPage(database, root, { page: 1 }, 9, 50).hasAnyDetections,
		false,
	);
	database.close();
});

test("configured rarity changes the queue, counting the threshold itself as rare", async () => {
	const database = bandedFixture();
	const root = await mkdtemp(
		path.join(tmpdir(), "songbook-review-configured-"),
	);
	const underThree = loadReviewPage(database, root, { page: 1 }, 2, 50);
	assert.deepEqual(
		[...new Set(underThree.candidates.map((row) => row.comName))],
		["Cedar Waxwing", "Common Loon"],
	);
	assert.equal(underThree.rareSpeciesMax, 2);
	assert.equal(
		loadReviewPage(database, root, { page: 1 }, 10, 50).speciesTotal,
		4,
	);
	database.close();
});

test("a recording BirdNET was already sure about stays out of the queue", async () => {
	const database = bandedFixture();
	database
		.prepare(
			"UPDATE detections SET Confidence=0.95 WHERE File_Name='Common_Loon-0.mp3'",
		)
		.run();
	const root = await mkdtemp(path.join(tmpdir(), "songbook-review-confident-"));
	const page = loadReviewPage(database, root, { page: 1 }, 9, 50);
	assert.equal(
		page.candidates.some((row) => (row.confidence ?? 0) >= 0.9),
		false,
	);
	assert.equal(page.total, 5);
	assert.equal(page.speciesTotal, 3);
	database.close();
});

test("signing off records a review without touching BirdNET's score", () => {
	const database = fixture();
	correctDetection(database, 1);
	assert.equal(
		database.prepare("SELECT Confidence FROM detections WHERE rowid=1").get()
			?.Confidence,
		0.4,
	);
	const review = database
		.prepare("SELECT Com_Name, action, confidence FROM reviews")
		.get();
	assert.equal(review?.Com_Name, "Scarlet Tanager");
	assert.equal(review?.action, "confirmed");
	assert.equal(review?.confidence, 0.4);
	database.close();
});

test("a detection marked not sure leaves the queue and stays flagged", () => {
	const database = fixture();
	const clips = [
		{
			date: "2026-07-27",
			time: "06:00",
			comName: "Scarlet Tanager",
			fileName: "Scarlet_Tanager-40-2026-07-27-songbook-06-00-00.mp3",
		},
		{
			date: "2026-07-26",
			time: "06:00",
			comName: "Blue Jay",
			fileName: "Blue_Jay-20-2026-07-26-songbook-06-00-00.mp3",
		},
	];
	assert.equal(unsureClipKeys(database, clips).size, 0);
	markDetectionUnsure(database, 1);
	assert.deepEqual([...unsureClipKeys(database, clips)], [clipKey(clips[0])]);
	assert.equal(
		loadReviewPage(database, "/missing", { page: 1 }).candidates.some(
			(row) => row.rowId === 1,
		),
		false,
	);
	database.close();
});

test("signing off twice leaves one review", () => {
	const database = fixture();
	correctDetection(database, 1);
	correctDetection(database, 1);
	assert.equal(database.prepare("SELECT COUNT(*) n FROM reviews").get()?.n, 1);
	database.close();
});

test("a signed-off detection drops out of the queue", async () => {
	const database = bandedFixture();
	const root = await mkdtemp(path.join(tmpdir(), "songbook-review-signed-"));
	const before = loadReviewPage(database, root, { page: 1 }, 9, 50);
	assert.equal(before.total, 6);
	const waxwing = before.candidates.find(
		(row) => row.comName === "Cedar Waxwing",
	);
	assert.ok(waxwing);
	correctDetection(database, waxwing.rowId);
	const after = loadReviewPage(database, root, { page: 1 }, 9, 50);
	assert.equal(after.total, 5);
	assert.equal(
		after.candidates.some((row) => row.comName === "Cedar Waxwing"),
		false,
	);
	database.close();
});

test("deleting a detection takes its review with it", async () => {
	const database = bandedFixture();
	const root = await mkdtemp(path.join(tmpdir(), "songbook-review-deleted-"));
	const page = loadReviewPage(database, root, { page: 1 }, 9, 50);
	const row = page.candidates[0];
	assert.ok(row);
	correctDetection(database, row.rowId);
	await deleteDetectionDirectly(database, root, row.rowId);
	assert.equal(database.prepare("SELECT COUNT(*) n FROM reviews").get()?.n, 0);
	database.close();
});

test("the queue works on a station that has never reviewed anything", async () => {
	const database = bandedFixture();
	const root = await mkdtemp(path.join(tmpdir(), "songbook-review-virgin-"));
	assert.equal(
		database.prepare("SELECT 1 FROM sqlite_master WHERE name='reviews'").get(),
		undefined,
	);
	assert.equal(loadReviewPage(database, root, { page: 1 }, 9, 50).total, 6);
	database.close();
});

test("recategorizing a shared recording copies assets for the selected row", async () => {
	const database = fixture();
	database
		.prepare("INSERT INTO detections VALUES (?, ?, ?, ?, ?, ?)")
		.run(
			"2026-07-27",
			"06:01",
			"Piranga olivacea",
			"Scarlet Tanager",
			0.5,
			"Scarlet_Tanager-40-2026-07-27-songbook-06-00-00.mp3",
		);
	const root = await mkdtemp(path.join(tmpdir(), "songbook-review-shared-"));
	const oldDir = path.join(root, "By_Date", "2026-07-27", "Scarlet_Tanager");
	mkdirSync(oldDir, { recursive: true });
	const oldAudio = path.join(
		oldDir,
		"Scarlet_Tanager-40-2026-07-27-songbook-06-00-00.mp3",
	);
	writeFileSync(oldAudio, "shared audio");
	await recategorizeDetection(
		database,
		root,
		1,
		{ sciName: "Cyanocitta cristata", comName: "Blue Jay" },
		[{ sciName: "Cyanocitta cristata", comName: "Blue Jay" }],
	);
	const newAudio = path.join(
		root,
		"By_Date",
		"2026-07-27",
		"Blue_Jay",
		"Blue_Jay-40-2026-07-27-songbook-06-00-00.mp3",
	);
	assert.equal(readFileSync(oldAudio, "utf8"), "shared audio");
	assert.equal(readFileSync(newAudio, "utf8"), "shared audio");
	assert.equal(
		database.prepare("SELECT Confidence FROM detections WHERE rowid=1").get()
			?.Confidence,
		0.4,
	);
	const review = database
		.prepare("SELECT Com_Name, File_Name, action FROM reviews")
		.get();
	assert.equal(review?.Com_Name, "Blue Jay");
	assert.equal(
		review?.File_Name,
		"Blue_Jay-40-2026-07-27-songbook-06-00-00.mp3",
	);
	assert.equal(review?.action, "recategorized");
	database.close();
});

test("recategorization restores audio when updating the detection fails", async () => {
	const database = fixture();
	database.exec(
		"CREATE TRIGGER locked BEFORE UPDATE ON detections BEGIN SELECT RAISE(ABORT, 'detection locked'); END",
	);
	const root = await mkdtemp(path.join(tmpdir(), "songbook-review-rollback-"));
	const oldDir = path.join(root, "By_Date", "2026-07-27", "Scarlet_Tanager");
	mkdirSync(oldDir, { recursive: true });
	const oldAudio = path.join(
		oldDir,
		"Scarlet_Tanager-40-2026-07-27-songbook-06-00-00.mp3",
	);
	writeFileSync(oldAudio, "audio");
	await assert.rejects(
		recategorizeDetection(
			database,
			root,
			1,
			{ sciName: "Cyanocitta cristata", comName: "Blue Jay" },
			[{ sciName: "Cyanocitta cristata", comName: "Blue Jay" }],
		),
		/detection locked/,
	);
	assert.equal(readFileSync(oldAudio, "utf8"), "audio");
	assert.equal(
		database.prepare("SELECT Com_Name FROM detections WHERE rowid=1").get()
			?.Com_Name,
		"Scarlet Tanager",
	);
	database.close();
});
