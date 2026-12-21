import "@tanstack/react-start/server-only";

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

import type { SettingsCardKind } from "./settings-data.ts";
import { skipSystemActions } from "./station-paths.server.ts";

/** The station's one service: it records and analyses. */
export const STATION_SERVICE = "songbook.service";

export type SettingsCommandRunner = (
	executable: string,
	args: readonly string[],
	stdin?: string,
) => Promise<void>;

export type SettingsSystemContext = {
	previousTimezone?: string;
	timezone?: string;
	timezoneFileExists?: boolean;
	skipSystemActions?: boolean;
};

const SERVICES = {
	station: [STATION_SERVICE],
	detection: [STATION_SERVICE],
	highlights: [],
	artwork: [],
	updates: [],
} as const satisfies Record<SettingsCardKind, readonly string[]>;

const defaultRunner: SettingsCommandRunner = (executable, args, stdin) =>
	new Promise((resolve, reject) => {
		const child = spawn(executable, [...args], {
			shell: false,
			stdio: [stdin === undefined ? "ignore" : "pipe", "ignore", "ignore"],
			windowsHide: true,
		});
		child.once("error", reject);
		child.once("exit", (code) => {
			if (code === 0) resolve();
			else reject(new Error("System action failed"));
		});
		if (stdin !== undefined) child.stdin?.end(stdin);
	});

export function servicesFor(
	cards: readonly SettingsCardKind[] = Object.keys(
		SERVICES,
	) as SettingsCardKind[],
): string[] {
	return [...new Set(cards.flatMap((kind) => SERVICES[kind]))];
}

function skipRequested(context: SettingsSystemContext) {
	return context.skipSystemActions === true || skipSystemActions();
}

export async function restartServices(
	cards?: readonly SettingsCardKind[],
	context: SettingsSystemContext = {},
	runner: SettingsCommandRunner = defaultRunner,
) {
	const services = servicesFor(cards);
	if (services.length === 0) return { attempted: false, skipped: false };
	if (skipRequested(context)) return { attempted: false, skipped: true };
	await runner("sudo", ["systemctl", "restart", ...services]);
	return { attempted: true, skipped: false };
}

export async function stopStationServices(
	context: SettingsSystemContext = {},
	runner: SettingsCommandRunner = defaultRunner,
) {
	if (skipRequested(context)) return { attempted: false, skipped: true };
	await runner("sudo", ["systemctl", "stop", STATION_SERVICE]);
	return { attempted: true, skipped: false };
}

export async function startStationServices(
	context: SettingsSystemContext = {},
	runner: SettingsCommandRunner = defaultRunner,
) {
	if (skipRequested(context)) return { attempted: false, skipped: true };
	await runner("sudo", ["systemctl", "start", STATION_SERVICE]);
	return { attempted: true, skipped: false };
}

export type PowerAction = "reboot" | "poweroff";

export async function powerStation(
	action: PowerAction,
	context: SettingsSystemContext = {},
	runner: SettingsCommandRunner = defaultRunner,
) {
	if (skipRequested(context)) return { attempted: false, skipped: true };
	await runner("sudo", ["systemctl", "--no-block", action]);
	return { attempted: true, skipped: false };
}

export async function runCardSystemActions(
	kind: SettingsCardKind,
	context: SettingsSystemContext = {},
	runner: SettingsCommandRunner = defaultRunner,
) {
	const timezoneChanges =
		kind === "station" &&
		context.timezone !== undefined &&
		context.timezone !== context.previousTimezone;
	const hasActions = timezoneChanges || servicesFor([kind]).length > 0;
	if (skipRequested(context)) return { attempted: false, skipped: hasActions };

	let attempted = false;
	if (timezoneChanges) {
		attempted = true;
		await runner("sudo", [
			"timedatectl",
			"set-timezone",
			context.timezone as string,
		]);
		if (context.timezoneFileExists ?? existsSync("/etc/timezone"))
			await runner(
				"sudo",
				["tee", "/etc/timezone"],
				`${context.timezone as string}\n`,
			);
		// Node reads the system time zone once; assigning TZ makes it read again.
		process.env.TZ = context.timezone;
	}
	const restart = await restartServices([kind], context, runner);
	return { attempted: attempted || restart.attempted, skipped: false };
}
