import "@tanstack/react-start/server-only";

import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { updateDir as updateDirectory } from "./station-paths.server.ts";
import {
	parseUpdateState,
	UNMANAGED_UPDATE_STATE,
	type UpdateState,
} from "./updates-data.ts";

async function readOptional(file: string) {
	try {
		return await readFile(file, "utf8");
	} catch {
		return null;
	}
}

export async function loadUpdateState(
	directory = updateDirectory(),
): Promise<UpdateState> {
	if (!directory) return UNMANAGED_UPDATE_STATE;
	const [installed, status] = await Promise.all([
		readOptional(path.join(directory, "installed.json")),
		readOptional(path.join(directory, "update-status.json")),
	]);
	return parseUpdateState(installed, status);
}

type UpdaterAction = "check" | "install";

/** The systemctl line, run with sudo, that starts the updater. A check waits for
 * its result; an install runs on after the web UI restarts. */
export function updaterCommand(action: UpdaterAction): string[] {
	return action === "check"
		? ["systemctl", "start", "songbook-update-check.service"]
		: ["systemctl", "start", "--no-block", "songbook-update-now.service"];
}

export async function startUpdater(action: UpdaterAction): Promise<void> {
	if ((await runUpdater(action)) !== 0)
		throw new Error("The updater could not start.");
}

export async function checkForUpdates(): Promise<UpdateState> {
	await runUpdater("check");
	return loadUpdateState();
}

function runUpdater(action: UpdaterAction): Promise<number> {
	if (!updateDirectory())
		return Promise.reject(
			new Error("This copy of the web UI isn't managed by the updater."),
		);
	return new Promise((resolve, reject) => {
		const child = spawn("sudo", updaterCommand(action), {
			shell: false,
			stdio: "ignore",
			windowsHide: true,
		});
		child.once("error", () =>
			reject(new Error("The updater could not start.")),
		);
		child.once("exit", (code) => resolve(code ?? 1));
	});
}
