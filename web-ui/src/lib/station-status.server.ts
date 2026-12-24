import "@tanstack/react-start/server-only";

import { spawn } from "node:child_process";

import { isDemo } from "./demo.server.ts";
import type { ServiceState } from "./health-data.ts";
import { STATION_SERVICE } from "./settings-system.server.ts";
import { shareRead } from "./shared-read.ts";
import type { StationStatus } from "./station-status.ts";

export const STATION_STATUS_COMMAND = [
	"is-active",
	"--quiet",
	STATION_SERVICE,
] as const;

export const ANALYZER_STATE_COMMAND = [
	"show",
	STATION_SERVICE,
	"--property=LoadState,ActiveState,ActiveEnterTimestampMonotonic",
] as const;

const TIMEOUT_MS = 3_000;

// Shorter than the 30s sidebar status poll, so a lone viewer still gets a fresh read each time.
const STATION_STATUS_TTL_MS = 25_000;

function runSystemctl(
	args: readonly string[],
): Promise<{ code: number | null; output: string } | null> {
	return new Promise((resolve) => {
		let settled = false;
		const finish = (result: { code: number | null; output: string } | null) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolve(result);
		};

		let child: ReturnType<typeof spawn>;
		try {
			child = spawn("systemctl", [...args], {
				shell: false,
				stdio: ["ignore", "pipe", "ignore"],
				windowsHide: true,
			});
		} catch {
			resolve(null);
			return;
		}
		const timer = setTimeout(() => {
			child.kill();
			finish(null);
		}, TIMEOUT_MS);
		let output = "";
		child.stdout?.setEncoding("utf8");
		child.stdout?.on("data", (chunk: string) => {
			output += chunk;
		});
		child.once("error", () => finish(null));
		child.once("close", (code) => finish({ code, output }));
	});
}

export async function readAnalyzerState(): Promise<ServiceState | null> {
	const result = await runSystemctl(ANALYZER_STATE_COMMAND);
	if (result?.code !== 0) return null;
	const loadState = /^LoadState=(.+)$/m.exec(result.output)?.[1]?.trim();
	const activeState = /^ActiveState=(.+)$/m.exec(result.output)?.[1]?.trim();
	const enteredUs = Number(
		/^ActiveEnterTimestampMonotonic=(\d+)$/m.exec(result.output)?.[1],
	);
	if (!loadState || !activeState) return null;
	return enteredUs > 0
		? { loadState, activeState, activeEnterMonotonicUs: enteredUs }
		: { loadState, activeState };
}

async function queryStationStatus(): Promise<StationStatus> {
	if (isDemo()) return "live";
	const result = await runSystemctl(STATION_STATUS_COMMAND);
	if (!result) return "unknown";
	return result.code === 0 ? "live" : "offline";
}

export const readStationStatus = shareRead(queryStationStatus, {
	maxAgeMs: STATION_STATUS_TTL_MS,
});
