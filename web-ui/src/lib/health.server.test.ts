import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { mkdir, rm, utimes, writeFile } from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { BOOT_GRACE_SECONDS } from "./health-data.ts";

const SETTLED = BOOT_GRACE_SECONDS + 1;

// The station's data folder: set before the database module opens its file.
const root = mkdtempSync(path.join(tmpdir(), "songbook-health-"));
const incoming = path.join(root, "incoming");
const conf = path.join(root, "songbook.conf");
const previous = {
	conf: process.env.SONGBOOK_CONF,
	data: process.env.SONGBOOK_DATA_DIR,
};
process.env.SONGBOOK_CONF = conf;
process.env.SONGBOOK_DATA_DIR = root;
const { loadStationHealth } = await import("./health.server.ts");
const { sqlite } = await import("~/db/index.ts");

function restore(name: string, value: string | undefined) {
	if (value === undefined) delete process.env[name];
	else process.env[name] = value;
}

before(async () => {
	await mkdir(incoming);
});

after(async () => {
	sqlite.close();
	restore("SONGBOOK_CONF", previous.conf);
	restore("SONGBOOK_DATA_DIR", previous.data);
	await rm(root, { recursive: true, force: true });
});

function kinds(health: { toDos: { kind: string }[] }) {
	return health.toDos.map((toDo) => toDo.kind);
}

test("a station with recent audio and a location has no file-based to-dos", async () => {
	await writeFile(conf, `LATITUDE=45.5\nLONGITUDE=-75.1\n`);
	const health = await loadStationHealth({ uptimeSeconds: SETTLED });
	assert.deepEqual(
		kinds(health).filter((kind) => kind !== "disk" && kind !== "analyzer"),
		[],
	);
});

test("an old incoming folder and a zero location are reported", async () => {
	await writeFile(conf, `LATITUDE=0.0000\nLONGITUDE=0.0000\n`);
	const hourAgo = new Date(Date.now() - 3_600_000);
	await utimes(incoming, hourAgo, hourAgo);
	const health = await loadStationHealth({ uptimeSeconds: SETTLED });
	assert.ok(kinds(health).includes("location"));
	assert.ok(kinds(health).includes("audio"));
});

test("a zero location puts the station in setup and keeps its readings", async () => {
	await writeFile(
		conf,
		`LATITUDE=0.0000\nLONGITUDE=0.0000\nSITE_NAME="Backyard"\n`,
	);
	const health = await loadStationHealth({ uptimeSeconds: SETTLED });
	assert.equal(health.settingUp, true);
	assert.equal(health.checks.location.state, "failing");
	assert.equal(health.checks.location.latitude, 0);
	assert.equal(health.checks.name.name, "Backyard");
	assert.equal(health.checks.uptimeSeconds, SETTLED);
});

test("a station named after its host is flagged without blocking setup", async () => {
	await writeFile(
		conf,
		`SITE_NAME="${hostname()}"\nLATITUDE=45.5\nLONGITUDE=-75.1\n`,
	);
	const health = await loadStationHealth({ uptimeSeconds: SETTLED });
	assert.equal(health.checks.name.state, "default");
	assert.equal(health.settingUp, false);
	assert.ok(!kinds(health).includes("name"));
});

test("a just-booted station doesn't report stale audio", async () => {
	await writeFile(conf, `LATITUDE=45.5\nLONGITUDE=-75.1\n`);
	const hourAgo = new Date(Date.now() - 3_600_000);
	await utimes(incoming, hourAgo, hourAgo);
	const health = await loadStationHealth({ uptimeSeconds: 30 });
	assert.ok(!kinds(health).includes("audio"));
});

test("a missing incoming folder is unknown, not a to-do", async () => {
	await writeFile(conf, "LATITUDE=45.5\nLONGITUDE=-75.1\n");
	await rm(incoming, { recursive: true });
	try {
		const health = await loadStationHealth({ uptimeSeconds: SETTLED });
		assert.ok(!kinds(health).includes("audio"));
		assert.equal(health.checks.audio.state, "unknown");
	} finally {
		await mkdir(incoming);
	}
});

test("a config's old RECS_DIR is ignored: audio is read from the data folder", async () => {
	const elsewhere = path.join(root, "elsewhere");
	await mkdir(elsewhere, { recursive: true });
	await writeFile(
		conf,
		`LATITUDE=45.5\nLONGITUDE=-75.1\nRECS_DIR=${elsewhere}\n`,
	);
	const hourAgo = new Date(Date.now() - 3_600_000);
	await utimes(incoming, hourAgo, hourAgo);
	const health = await loadStationHealth({ uptimeSeconds: SETTLED });
	assert.ok(kinds(health).includes("audio"));
});

test("an unreadable config is unknown, not a to-do", async () => {
	await rm(conf, { force: true });
	await utimes(incoming, new Date(), new Date());
	const health = await loadStationHealth({ uptimeSeconds: SETTLED });
	assert.deepEqual(
		kinds(health).filter((kind) => kind !== "analyzer"),
		[],
	);
});
