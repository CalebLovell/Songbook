import assert from "node:assert/strict";
import { homedir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";

import { stationDataPaths } from "./data-backup.server.ts";
import {
	backupsDir,
	clipsDir,
	incomingDir,
	labelsPath,
	listsDir,
	modelDir,
	pythonPath,
	skipSystemActions,
	stationDatabasePath,
	stationDataDir,
	updateDir,
} from "./station-paths.server.ts";

const VARIABLES = [
	"SONGBOOK_CONF",
	"SONGBOOK_AUTH_CONF",
	"SONGBOOK_DATA_DIR",
	"SONGBOOK_DB_PATH",
	"SONGBOOK_MODEL_DIR",
	"SONGBOOK_LABELS_PATH",
	"SONGBOOK_LISTS_DIR",
	"SONGBOOK_UPDATE_DIR",
	"SONGBOOK_PYTHON",
	"SONGBOOK_SKIP_SYSTEM_ACTIONS",
] as const;

function isolate(t: TestContext) {
	const saved = Object.fromEntries(
		VARIABLES.map((name) => [name, process.env[name]]),
	);
	for (const name of VARIABLES) delete process.env[name];
	t.after(() => {
		for (const [name, value] of Object.entries(saved)) {
			if (value === undefined) delete process.env[name];
			else process.env[name] = value;
		}
	});
}

test("unset, the station's files sit where an install puts them", (t) => {
	isolate(t);
	const data = path.join(homedir(), "songbook-data");
	assert.equal(stationDataDir(), data);
	assert.equal(stationDatabasePath(), path.join(data, "songbook.db"));
	assert.equal(clipsDir(), path.join(data, "clips"));
	assert.equal(incomingDir(), path.join(data, "incoming"));
	assert.equal(backupsDir(), path.join(data, "backups"));
	assert.equal(listsDir(), path.join(data, "lists"));
	assert.equal(modelDir(), path.resolve("../station/model"));
	assert.equal(labelsPath(), path.resolve("../station/model/labels.txt"));
	assert.equal(
		pythonPath(),
		path.join(homedir(), "songbook", ".venv", "bin", "python"),
	);
	assert.equal(updateDir(), undefined);
	assert.equal(skipSystemActions(), false);
});

test("every path follows SONGBOOK_DATA_DIR and SONGBOOK_MODEL_DIR", (t) => {
	isolate(t);
	const data = path.resolve("fixture-data");
	process.env.SONGBOOK_DATA_DIR = data;
	process.env.SONGBOOK_MODEL_DIR = path.resolve("fixture-model");
	assert.equal(stationDatabasePath(), path.join(data, "songbook.db"));
	assert.equal(clipsDir(), path.join(data, "clips"));
	assert.equal(incomingDir(), path.join(data, "incoming"));
	assert.equal(backupsDir(), path.join(data, "backups"));
	assert.equal(listsDir(), path.join(data, "lists"));
	assert.equal(labelsPath(), path.resolve("fixture-model", "labels.txt"));
});

test("the service's own variables win over the derived paths", (t) => {
	isolate(t);
	process.env.SONGBOOK_DATA_DIR = path.resolve("fixture-data");
	process.env.SONGBOOK_DB_PATH = path.resolve("elsewhere", "songbook.db");
	process.env.SONGBOOK_LABELS_PATH = path.resolve("elsewhere", "labels.txt");
	process.env.SONGBOOK_LISTS_DIR = path.resolve("elsewhere", "lists");
	process.env.SONGBOOK_PYTHON = "/opt/python";
	process.env.SONGBOOK_UPDATE_DIR = "/home/pi/songbook-web";
	process.env.SONGBOOK_SKIP_SYSTEM_ACTIONS = "1";
	assert.equal(stationDatabasePath(), path.resolve("elsewhere", "songbook.db"));
	assert.equal(labelsPath(), path.resolve("elsewhere", "labels.txt"));
	assert.equal(listsDir(), path.resolve("elsewhere", "lists"));
	assert.equal(pythonPath(), "/opt/python");
	assert.equal(updateDir(), "/home/pi/songbook-web");
	assert.equal(skipSystemActions(), true);
});

test("backups and restores work beside the clips, in the data folder", (t) => {
	isolate(t);
	const data = path.resolve("fixture-data");
	process.env.SONGBOOK_DATA_DIR = data;
	process.env.SONGBOOK_CONF = path.resolve("fixture.conf");
	const paths = stationDataPaths();
	assert.equal(paths.databasePath, path.join(data, "songbook.db"));
	assert.equal(paths.clipsDir, path.join(data, "clips"));
	assert.equal(paths.backupsDir, path.join(data, "backups"));
	assert.equal(paths.speciesListDir, path.join(data, "lists"));
	assert.equal(paths.settingsPath, path.resolve("fixture.conf"));
});
