// The one shared dev server: starts it on the port if nothing is listening
// there, otherwise attaches to the running one. The server is detached so it
// outlives whichever Claude session or terminal started it; this script only
// streams its log and exits when the server stops. Works on Windows and Linux.
import { spawn } from "node:child_process";
import {
	closeSync,
	existsSync,
	mkdirSync,
	openSync,
	readSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { connect, createServer } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.DEV_PORT ?? 5199);
const devDir = join(root, ".dev");
const log = join(devDir, `dev-server-${port}.log`);
const lock = join(devDir, `dev-server-${port}.lock`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function reachable(host) {
	return new Promise((resolve) => {
		const socket = connect({ host, port });
		socket.setTimeout(1000);
		socket.once("connect", () => {
			socket.destroy();
			resolve(true);
		});
		socket.once("timeout", () => {
			socket.destroy();
			resolve(false);
		});
		socket.once("error", () => resolve(false));
	});
}

async function listening() {
	return (await reachable("127.0.0.1")) || (await reachable("::1"));
}

async function withLock(task) {
	for (let tries = 0; ; tries++) {
		try {
			mkdirSync(lock);
			break;
		} catch {
			const stale = Date.now() - statSync(lock).mtimeMs > 180_000;
			if (stale || tries > 300) rmSync(lock, { recursive: true, force: true });
			else await sleep(500);
		}
	}
	try {
		await task();
	} finally {
		rmSync(lock, { recursive: true, force: true });
	}
}

function startServer() {
	writeFileSync(log, "");
	if (process.platform === "win32") {
		// WMI creates the process outside the caller's job, so stopping the
		// preview that ran this script doesn't kill the server.
		const command = `cmd /c npm run dev -- --port ${port} --strictPort > "${log}" 2>&1`;
		const create = `Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = '${command}'; CurrentDirectory = '${root}' } | Out-Null`;
		spawn("powershell.exe", ["-NoProfile", "-Command", create], {
			stdio: "ignore",
			windowsHide: true,
		});
		return;
	}
	const out = openSync(log, "a");
	const child = spawn(
		"npm",
		["run", "dev", "--", "--port", String(port), "--strictPort"],
		{
			cwd: root,
			detached: true,
			stdio: ["ignore", out, out],
		},
	);
	child.unref();
	closeSync(out);
}

mkdirSync(devDir, { recursive: true });
await withLock(async () => {
	if (await listening()) {
		console.log(`Reusing the dev server already running on http://localhost:${port}`);
		return;
	}
	console.log(`Starting the dev server on http://localhost:${port}`);
	startServer();
	for (let i = 0; i < 240 && !(await listening()); i++) await sleep(500);
});

const assignedPort = Number(process.env.PORT);
if (assignedPort && assignedPort !== port) {
	// A preview launcher that moved off the busy port still reaches the one server.
	createServer((client) => {
		const upstream = connect({ host: "localhost", port });
		client.pipe(upstream).pipe(client);
		client.on("error", () => upstream.destroy());
		upstream.on("error", () => client.destroy());
	})
		.listen(assignedPort)
		.unref();
	console.log(`Forwarding http://localhost:${assignedPort} to ${port}`);
}

console.log(`Log: web-ui/.dev/dev-server-${port}.log`);
let offset = 0;
function streamLog() {
	if (!existsSync(log)) return;
	const size = statSync(log).size;
	if (size < offset) offset = 0;
	if (size === offset) return;
	const fd = openSync(log, "r");
	const chunk = Buffer.alloc(size - offset);
	readSync(fd, chunk, 0, chunk.length, offset);
	closeSync(fd);
	offset = size;
	process.stdout.write(chunk);
}
while (await listening()) {
	streamLog();
	await sleep(2000);
}
streamLog();
console.log(`The dev server on ${port} stopped.`);
