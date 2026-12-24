#!/usr/bin/env node
// Runs the web UI as the demo station: `node demo/dev.mjs`. Builds the demo data first if there is none, then serves
// web-ui's dev server on DEMO_PORT (5299) against demo/.data with
// SONGBOOK_DEMO=1. It stays in the foreground; stop it with Ctrl+C.
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const demo = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(demo);
const data = path.join(demo, ".data");
const port = process.env.DEMO_PORT ?? "5299";
const python = process.platform === "win32" ? "python" : "python3";

if (!existsSync(path.join(data, "songbook.db"))) {
	const built = spawnSync(python, [path.join(demo, "build.py")], { stdio: "inherit" });
	if (built.status !== 0) process.exit(built.status ?? 1);
}

const env = {
	...process.env,
	SONGBOOK_DEMO: "1",
	SONGBOOK_DATA_DIR: data,
	SONGBOOK_CONF: path.join(data, "songbook.conf"),
	SONGBOOK_AUTH_CONF: path.join(data, "auth.conf"),
	SONGBOOK_MODEL_DIR: path.join(root, "station", "model"),
	SONGBOOK_SKIP_SYSTEM_ACTIONS: "1",
};
delete env.PORT; // web-ui's dev-server.mjs reserves PORT for its forwarder

const server = spawn(
	"npm",
	["run", "dev", "--", "--port", port, "--strictPort"],
	{ cwd: path.join(root, "web-ui"), env, stdio: "inherit", shell: process.platform === "win32" },
);
for (const signal of ["SIGINT", "SIGTERM"]) {
	process.on(signal, () => server.kill(signal));
}
server.on("exit", (code) => process.exit(code ?? 0));
