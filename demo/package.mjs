#!/usr/bin/env node
// Builds the demo station into demo/.dist/: the web UI's production build, the
// demo data and the model's label files. demo/Dockerfile packs it as a container.
//
//   node demo/package.mjs          # build demo/.dist
//   node demo/package.mjs --run    # build it, then run it here on port 8080
//   node demo/package.mjs --run --no-build
import { execFileSync, spawn } from "node:child_process";
import {
	cpSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { bundleErrorReporting } from "./errors/bundle.mjs";

const demo = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(demo);
const dist = path.join(demo, ".dist");
const args = new Set(process.argv.slice(2));
const windows = process.platform === "win32";

const TIME_ZONE = "America/Chicago";
const PORT = "8080";
// What the web UI reads from station/model (labels.txt is written by build.py).
const MODEL_FILES = [
	"BirdNET+_V3.0_Global_12K_Labels.csv",
	"BirdNET+_Geomodel_V3.0.5_Global_14K_Labels.txt",
	"labels.txt",
	"labels.lang",
	"species_groups.json",
];

// What each main page asks for when it opens, which serve.mjs keeps ready.
const OPENINGS = [
	["getSiteInfo"],
	["getSearchSpecies"],
	["getTodaySnapshot"],
	["getTimelinePage", { period: "day", anchor: "TODAY" }],
	["getLifeListCards"],
	["getDetectionsPage", { page: 1, sort: "recorded", direction: "desc" }],
	["getReviewPage", { page: 1 }],
	["getReviewCount"],
	["getReviewSpecies"],
	["getSpeciesFilterPage"],
	["getStationHealth"],
	["getSettingsPage"],
	["getDataSummaryFn"],
	["getUpdateState"],
	["getStationStatus"],
	["getStationRelease"],
	["getLearnRound", null],
];

/** The server's environment for --run; demo/Dockerfile has the container's. */
function serverEnv(base) {
	const data = path.posix.join(base, "data");
	return {
		NODE_ENV: "production",
		HOST: "0.0.0.0",
		PORT,
		TZ: TIME_ZONE,
		SONGBOOK_DEMO: "1",
		SONGBOOK_DATA_DIR: data,
		SONGBOOK_CONF: `${data}/songbook.conf`,
		SONGBOOK_MODEL_DIR: path.posix.join(base, "model"),
		SONGBOOK_SKIP_SYSTEM_ACTIONS: "1",
	};
}

function run(command, commandArgs, options = {}) {
	execFileSync(command, commandArgs, { stdio: "inherit", shell: windows, ...options });
}

/** Finds the address the build gave each server function. */
function serverFunctions(app) {
	const code = path.join(app, "server", "_ssr");
	const functions = {};
	for (const file of readdirSync(code).filter((name) => name.endsWith(".mjs"))) {
		const text = readFileSync(path.join(code, file), "utf8");
		for (const [, id, name] of text.matchAll(/\bid: "([0-9a-f]{64})",\s*name: "(\w+)"/g)) {
			functions[name] = `/_serverFn/${id}`;
		}
	}
	return functions;
}

function writeRequests() {
	const { toJSON } = createRequire(path.join(root, "web-ui", "package.json"))("seroval");
	const functions = serverFunctions(path.join(dist, "app"));
	const openings = OPENINGS.map(([name, ...data]) => {
		if (!functions[name]) throw new Error(`The web UI has no server function ${name}; update OPENINGS`);
		if (data.length === 0) return functions[name];
		const payload = JSON.stringify(toJSON({ data: data[0] }));
		return `${functions[name]}?${new URLSearchParams({ payload })}`;
	});
	writeFileSync(path.join(dist, "requests.json"), JSON.stringify({ functions, openings }, null, "\t"));
}

async function build() {
	run(windows ? "python" : "python3", [path.join(demo, "build.py")]);
	// The source maps let Sentry name the line an error came from. The code is public anyway.
	run("npm", ["run", "build", "--", "--sourcemap"], {
		cwd: path.join(root, "web-ui"),
		env: { ...process.env, SONGBOOK_DEMO: "1" },
	});

	rmSync(dist, { recursive: true, force: true });
	mkdirSync(dist, { recursive: true });
	cpSync(path.join(root, "web-ui", ".output"), path.join(dist, "app"), { recursive: true });
	const data = path.join(demo, ".data");
	for (const name of ["songbook.db", "songbook.conf", "location_weeks.json"]) {
		cpSync(path.join(data, name), path.join(dist, "data", name));
	}
	cpSync(path.join(data, "clips", "pool"), path.join(dist, "data", "clips", "pool"), {
		recursive: true,
	});
	cpSync(path.join(data, "lists"), path.join(dist, "data", "lists"), { recursive: true });
	for (const name of MODEL_FILES) {
		cpSync(path.join(root, "station", "model", name), path.join(dist, "model", name));
	}
	for (const name of ["serve.mjs", "cache.mjs", "public-page.mjs", "kept-page.mjs", "site-files.mjs", "public", "errors/settings.mjs", "errors/tunnel.mjs"]) {
		cpSync(path.join(demo, name), path.join(dist, name), { recursive: true });
	}
	await bundleErrorReporting(dist);
	writeRequests();
	console.log(`Packaged the demo into ${dist}`);
}

function runHere() {
	const local = Object.fromEntries(
		Object.entries(serverEnv(dist.replaceAll("\\", "/"))).map(([key, value]) => [
			key,
			value,
		]),
	);
	console.log(`Serving the packaged demo on http://localhost:${PORT}`);
	const server = spawn(process.execPath, [path.join(dist, "serve.mjs")], {
		env: { ...process.env, ...local },
		stdio: "inherit",
	});
	for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.kill(signal));
	server.on("exit", (code) => process.exit(code ?? 0));
}

if (!args.has("--no-build") || !existsSync(dist)) await build();
if (args.has("--run")) runHere();
