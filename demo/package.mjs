#!/usr/bin/env node
// Builds the demo station into demo/.dist/, a folder any container host can
// build and run: the web UI's production build, the demo data, the model's
// label files and a Dockerfile.
//
//   node demo/package.mjs          # build demo/.dist
//   node demo/package.mjs --run    # build it, then run it here on port 8080
//   node demo/package.mjs --run --no-build
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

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

/** The server's environment, with paths under `base` (/srv in the container). */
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
		SONGBOOK_AUTH_CONF: `${data}/auth.conf`,
		SONGBOOK_MODEL_DIR: path.posix.join(base, "model"),
		SONGBOOK_SKIP_SYSTEM_ACTIONS: "1",
	};
}

function run(command, commandArgs, options = {}) {
	execFileSync(command, commandArgs, { stdio: "inherit", shell: windows, ...options });
}

function build() {
	run(windows ? "python" : "python3", [path.join(demo, "build.py")]);
	run("npm", ["run", "build"], { cwd: path.join(root, "web-ui") });

	rmSync(dist, { recursive: true, force: true });
	mkdirSync(dist, { recursive: true });
	cpSync(path.join(root, "web-ui", ".output"), path.join(dist, "app"), { recursive: true });
	// Railway never uploads a node_modules folder, so the server's goes as a tar.
	run("tar", ["-cf", "node_modules.tar", "-C", "app/server", "node_modules"], { cwd: dist });
	const data = path.join(demo, ".data");
	for (const name of ["songbook.db", "songbook.conf", "location_weeks.json"]) {
		cpSync(path.join(data, name), path.join(dist, "data", name));
	}
	cpSync(path.join(data, "clips", "pool"), path.join(dist, "data", "clips", "pool"), {
		recursive: true,
	});
	for (const name of MODEL_FILES) {
		cpSync(path.join(root, "station", "model", name), path.join(dist, "model", name));
	}

	const env = Object.entries(serverEnv("/srv"))
		.map(([key, value]) => `ENV ${key}=${value}`)
		.join("\n");
	writeFileSync(
		path.join(dist, "Dockerfile"),
		`FROM node:22-slim
# SQLite's 'localtime' (the detections view) needs the system's zone files, and
# the Station page reads the time zone from /etc/timezone.
RUN apt-get update && apt-get install -y --no-install-recommends tzdata \\
 && rm -rf /var/lib/apt/lists/* \\
 && echo ${TIME_ZONE} > /etc/timezone
${env}
COPY app /srv/app
ADD node_modules.tar /srv/app/server/
COPY data /srv/data
COPY model /srv/model
USER node
EXPOSE ${PORT}
CMD ["node", "/srv/app/server/index.mjs"]
`,
	);
	// gcloud reads .gitignore when there's no .gcloudignore; send everything.
	writeFileSync(path.join(dist, ".gcloudignore"), "# Upload everything\n");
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
	const server = spawn(process.execPath, [path.join(dist, "app", "server", "index.mjs")], {
		env: { ...process.env, ...local },
		stdio: "inherit",
	});
	for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.kill(signal));
	server.on("exit", (code) => process.exit(code ?? 0));
}

if (!args.has("--no-build") || !existsSync(dist)) build();
if (args.has("--run")) runHere();
