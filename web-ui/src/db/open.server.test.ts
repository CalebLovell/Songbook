import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, test } from "node:test";

import { openDetectionsDatabase } from "./open.server.ts";

const LOCK_MS = 500;
const LOCK_HOLDER = `
const { writeSync } = require("node:fs");
const { DatabaseSync } = require("node:sqlite");
const database = new DatabaseSync(process.argv[1]);
database.exec("BEGIN EXCLUSIVE");
writeSync(1, "locked\\n");
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.argv[2]));
database.exec("ROLLBACK");
`;

const directories: string[] = [];

afterEach(async () => {
	for (const directory of directories.splice(0))
		await rm(directory, { recursive: true, force: true });
});

async function databaseWithOneDetection() {
	const directory = await mkdtemp(path.join(tmpdir(), "songbook-open-db-"));
	directories.push(directory);
	const databasePath = path.join(directory, "songbook.db");
	const database = new DatabaseSync(databasePath);
	database.exec(`PRAGMA journal_mode = DELETE;
		CREATE TABLE detections (Com_Name TEXT NOT NULL);
		INSERT INTO detections VALUES ('Carolina Wren');`);
	database.close();
	return databasePath;
}

async function whileAnotherProcessHoldsTheWriteLock(
	databasePath: string,
	run: () => void,
) {
	const holder = spawn(
		process.execPath,
		["-e", LOCK_HOLDER, databasePath, String(LOCK_MS)],
		{ stdio: ["ignore", "pipe", "pipe"] },
	);
	let stderr = "";
	holder.stderr.on("data", (chunk) => {
		stderr += chunk;
	});
	const exited = once(holder, "exit");
	await Promise.race([
		once(holder.stdout, "data"),
		exited.then(() => {
			throw new Error(`The lock holder exited early: ${stderr}`);
		}),
	]);
	run();
	const [code] = await exited;
	assert.equal(code, 0, stderr);
}

function countDetections(database: DatabaseSync) {
	return database.prepare("SELECT count(*) AS n FROM detections").get()?.n;
}

test("a read waits for another process's write lock instead of failing", async () => {
	const databasePath = await databaseWithOneDetection();
	const database = openDetectionsDatabase(databasePath, { readOnly: true });
	try {
		let count: unknown;
		await whileAnotherProcessHoldsTheWriteLock(databasePath, () => {
			count = countDetections(database);
		});
		assert.equal(count, 1);
	} finally {
		database.close();
	}
});

test("a write waits for another process's write lock instead of failing", async () => {
	const databasePath = await databaseWithOneDetection();
	const database = openDetectionsDatabase(databasePath, { readOnly: false });
	try {
		await whileAnotherProcessHoldsTheWriteLock(databasePath, () => {
			database
				.prepare("INSERT INTO detections VALUES (?)")
				.run("Green-winged Teal");
		});
		assert.equal(countDetections(database), 2);
	} finally {
		database.close();
	}
});
