import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import {
	powerStation,
	restartServices,
	runCardSystemActions,
	type SettingsCommandRunner,
	startStationServices,
	stopStationServices,
} from "./settings-system.server.ts";
import {
	ANALYZER_STATE_COMMAND,
	STATION_STATUS_COMMAND,
} from "./station-status.server.ts";
import { updaterCommand } from "./updates.server.ts";

// The station's sudoers grant: the web UI may run exactly these lines.
const SUDOERS = readFileSync(
	path.resolve("../station/system/sudoers.in"),
	"utf8",
);

const GRANTS = SUDOERS.split(/\r?\n/)
	.map((line) => /^@USER@ ALL=\(root\) NOPASSWD: \/usr\/bin\/(.+)$/.exec(line))
	.filter((match) => match !== null)
	.map((match) => match[1]);

function granted(command: string) {
	return GRANTS.some((grant) => {
		const regex = /^(\S+) \^(.*)\$$/.exec(grant);
		if (!regex) return grant === command;
		const [executable, ...args] = command.split(" ");
		return (
			executable === regex[1] &&
			new RegExp(`^${regex[2]}$`).test(args.join(" "))
		);
	});
}

function recorder(commands: string[]): SettingsCommandRunner {
	return async (executable, args) => {
		assert.equal(executable, "sudo");
		commands.push(args.join(" "));
	};
}

test("every sudo command the web UI runs is granted by the station", async () => {
	const commands: string[] = [];
	const run = recorder(commands);
	await restartServices(undefined, {}, run);
	await stopStationServices({}, run);
	await startStationServices({}, run);
	await powerStation("reboot", {}, run);
	await powerStation("poweroff", {}, run);
	await runCardSystemActions(
		"station",
		{
			previousTimezone: "America/Denver",
			timezone: "America/Argentina/Buenos_Aires",
			timezoneFileExists: true,
		},
		run,
	);
	commands.push(updaterCommand("check").join(" "));
	commands.push(updaterCommand("install").join(" "));
	assert.deepEqual(commands, [
		"systemctl restart songbook.service",
		"systemctl stop songbook.service",
		"systemctl start songbook.service",
		"systemctl --no-block reboot",
		"systemctl --no-block poweroff",
		"timedatectl set-timezone America/Argentina/Buenos_Aires",
		"tee /etc/timezone",
		"systemctl restart songbook.service",
		"systemctl start songbook-update-check.service",
		"systemctl start --no-block songbook-update-now.service",
	]);
	for (const command of commands)
		assert.ok(granted(command), `not in sudoers: ${command}`);
});

test("status reads ask systemd about the one station service", () => {
	assert.deepEqual(STATION_STATUS_COMMAND, [
		"is-active",
		"--quiet",
		"songbook.service",
	]);
	assert.deepEqual(ANALYZER_STATE_COMMAND, [
		"show",
		"songbook.service",
		"--property=LoadState,ActiveState,ActiveEnterTimestampMonotonic",
	]);
});
