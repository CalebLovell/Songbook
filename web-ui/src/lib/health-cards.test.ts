import assert from "node:assert/strict";
import { test } from "node:test";

import {
	backupSizeLine,
	formatSpan,
	healthAttention,
	healthCards,
} from "./health-cards.ts";
import type { StationChecks, StationHealth } from "./health-data.ts";
import type { AddressVisit } from "./station-address.ts";
import type { UpdateState } from "./updates-data.ts";

const NOW = Date.parse("2026-11-10T12:00:00Z");

const UP_TO_DATE: UpdateState = {
	managed: true,
	installed: { version: "v1.42.0", installedAt: "2026-11-01T03:00:00Z" },
	latest: { version: "v1.42.0" },
	checkedAt: "2026-11-10T09:00:00Z",
	state: "idle",
	message: null,
	target: null,
};

const BY_NAME: AddressVisit = {
	kind: "name",
	shown: "songbook.local",
	number: "192.168.1.20",
};

function cardsOf(
	view: StationHealth,
	updates: UpdateState | null = UP_TO_DATE,
	visit: AddressVisit = BY_NAME,
) {
	return healthCards(view, updates, visit, NOW);
}

const HEALTHY_CHECKS: StationChecks = {
	uptimeSeconds: 6 * 86_400,
	audio: {
		state: "healthy",
		ageSeconds: 14,
		source: "microphone",
		microphones: [
			{ card: 1, id: "Microphone", name: "KTMicro UAC 1.0 Microphone" },
		],
		peakDb: -41.6,
		problem: null,
	},
	analyzer: {
		state: "healthy",
		runningSeconds: 3 * 86_400 + 4 * 3_600,
		model: "BirdNET 2.4",
	},
	name: { state: "healthy", name: "Maple Street Feeders" },
	address: {
		name: "songbook.local",
		networks: [{ number: "192.168.1.20", mac: "b8:27:eb:00:00:01" }],
		router: "192.168.1.1",
		reserved: null,
		runId: "this-run",
	},
	location: {
		state: "healthy",
		latitude: 41.881,
		longitude: -87.627,
		timezone: "America/Chicago",
		place: null,
		timezoneFits: true,
	},
	power: { state: "steady" },
	backups: { ageSeconds: 13 * 86_400, historyDays: 200 },
	storage: {
		state: "healthy",
		usedPercent: 61.2,
		freeBytes: 41 * 1024 ** 3,
		threshold: 85,
		action: "purge",
	},
};

function health(
	checks: Partial<StationChecks>,
	extra: Partial<StationHealth> = {},
): StationHealth {
	return {
		diskUsedPercent: 61.2,
		toDos: [],
		checks: { ...HEALTHY_CHECKS, ...checks },
		settingUp: false,
		...extra,
	};
}

function card(view: StationHealth, id: string) {
	const found = cardsOf(view).find((each) => each.id === id);
	assert.ok(found, `${id} card missing`);
	return found;
}

test("a healthy station keeps every card green and says so", () => {
	const view = health({});
	const cards = cardsOf(view);
	assert.deepEqual(
		cards.map((each) => each.title),
		[
			"Name",
			"Address",
			"Location",
			"Audio input",
			"Power supply",
			"BirdNET model",
			"Storage",
			"Updates",
			"Backups",
		],
	);
	assert.ok(cards.every((each) => each.tone === "ok"));
	assert.equal(healthAttention(cards), null);
	assert.equal(card(view, "storage").figure, "62% used · 41.0 GB free");
	assert.equal(
		card(view, "model").details[0],
		"BirdNET 2.4 is checking every recording for birds.",
	);
});

test("a healthy audio card names the microphone and what it hears", () => {
	const audio = card(health({}), "audio");
	assert.equal(audio.figure, "KTMicro UAC 1.0 Microphone");
	assert.deepEqual(audio.details, [
		"Hearing sound, peaking at −42 dB.",
		"Last recording 14 seconds ago.",
	]);
});

test("an unplugged microphone says to plug one in, then check again", () => {
	const audio = card(
		health({
			audio: {
				...HEALTHY_CHECKS.audio,
				state: "failing",
				microphones: [],
				peakDb: null,
				problem: { kind: "no-microphone" },
			},
		}),
		"audio",
	);
	assert.equal(audio.tone, "problem");
	assert.equal(audio.figure, null);
	assert.equal(audio.problem?.title, "No microphone is plugged in");
	assert.deepEqual(audio.actions, [{ kind: "check-audio" }]);
});

test("a silent microphone keeps its name and drops the level", () => {
	const audio = card(
		health({
			audio: {
				...HEALTHY_CHECKS.audio,
				state: "failing",
				peakDb: null,
				problem: { kind: "silent", source: "microphone" },
			},
		}),
		"audio",
	);
	assert.equal(audio.figure, "KTMicro UAC 1.0 Microphone");
	assert.equal(
		audio.problem?.title,
		"The microphone isn't picking up any sound",
	);
	assert.deepEqual(audio.details, ["Last recording 14 seconds ago."]);
});

test("two microphones are both named", () => {
	const audio = card(
		health({
			audio: {
				...HEALTHY_CHECKS.audio,
				microphones: [
					{ card: 1, id: "Microphone", name: "KTMicro UAC 1.0 Microphone" },
					{ card: 3, id: "Boya", name: "BOYA BY-LM40" },
				],
			},
		}),
		"audio",
	);
	assert.equal(audio.figure, "2 microphones");
	assert.equal(
		audio.details[0],
		"Plugged in: KTMicro UAC 1.0 Microphone, BOYA BY-LM40.",
	);
});

test("the default name warns in yellow and keeps the name showing", () => {
	const name = card(
		health({ name: { state: "default", name: "Songbook Station" } }),
		"name",
	);
	assert.equal(name.tone, "warning");
	assert.equal(name.figure, "Songbook Station");
	assert.equal(name.problem?.title, "The station has the default name");
	assert.deepEqual(name.actions, [{ kind: "edit-name", primary: false }]);
});

test("the location card gives its coordinates and time zone", () => {
	const location = card(health({}), "location");
	assert.equal(location.figure, null);
	assert.deepEqual(location.details, []);
	assert.deepEqual(location.place, {
		latitude: 41.881,
		longitude: -87.627,
		coordinates: "41.8810, −87.6270",
		timezone: "America/Chicago",
	});
});

test("a broken check carries its own problem and fix", () => {
	const view = health(
		{
			audio: {
				...HEALTHY_CHECKS.audio,
				state: "failing",
				ageSeconds: 1_080,
				problem: { kind: "stopped" },
			},
			storage: { ...HEALTHY_CHECKS.storage, state: "failing", usedPercent: 88 },
		},
		{
			toDos: [
				{ kind: "audio", problem: { kind: "stopped" } },
				{ kind: "disk", usedPercent: 88, threshold: 85, action: "purge" },
			],
		},
	);
	const audio = card(view, "audio");
	assert.equal(audio.tone, "problem");
	assert.equal(audio.problem?.title, "No audio is arriving");
	assert.deepEqual(audio.actions, [{ kind: "check-audio" }]);
	assert.equal(card(view, "storage").problem?.title, "The disk is nearly full");
	assert.deepEqual(healthAttention(cardsOf(view)), {
		count: 2,
		broken: true,
		label: "2 need a look",
	});
});

test("a stopped model makes Restart BirdNET the primary action", () => {
	const view = health({
		analyzer: { state: "failing", runningSeconds: null, model: null },
	});
	const model = card(view, "model");
	assert.equal(model.problem?.title, "Bird analysis has stopped");
	assert.deepEqual(model.actions, [
		{ kind: "restart-birdnet", primary: true },
		{ kind: "tune-detection" },
	]);
	assert.deepEqual(card(health({}), "model").actions, [
		{ kind: "restart-birdnet", primary: false },
		{ kind: "tune-detection" },
	]);
});

test("a new station shows set-up cards, not problems", () => {
	const view = health(
		{
			name: { state: "failing", name: "raspberrypi" },
			location: {
				state: "failing",
				latitude: 0,
				longitude: 0,
				timezone: "America/Chicago",
				place: null,
				timezoneFits: null,
			},
			backups: { ageSeconds: null, historyDays: 200 },
		},
		{ settingUp: true, toDos: [{ kind: "location" }, { kind: "name" }] },
	);
	const cards = cardsOf(view);
	assert.equal(card(view, "name").tone, "setup");
	assert.equal(card(view, "backups").tone, "warning");
	assert.ok(cards.every((each) => each.tone !== "problem"));
	assert.deepEqual(healthAttention(cards), {
		count: 3,
		broken: false,
		label: "3 need a look",
	});
});

test("a power dip warns without counting as a problem", () => {
	const view = health({ power: { state: "dipped" } });
	assert.equal(card(view, "power").tone, "warning");
	assert.equal(card(view, "power").problem?.title, "The power supply dipped");
	assert.deepEqual(healthAttention(cardsOf(view)), {
		count: 1,
		broken: false,
		label: "1 needs a look",
	});
});

test("unreadable checks and a missing backup are counted apart", () => {
	const view = health({
		power: { state: "unknown" },
		backups: { ageSeconds: null, historyDays: 200 },
	});
	assert.equal(card(view, "power").figure, "Not known");
	assert.equal(card(view, "backups").figure, "No backup yet");
	assert.equal(healthAttention(cardsOf(view))?.count, 1);
});

test("a missing backup waits for a month of detections", () => {
	const young = card(
		health({ backups: { ageSeconds: null, historyDays: 29 } }),
		"backups",
	);
	assert.equal(young.tone, "ok");
	assert.equal(young.figure, "No backup yet");
	assert.equal(
		card(
			health({ backups: { ageSeconds: null, historyDays: null } }),
			"backups",
		).tone,
		"ok",
	);
	assert.equal(
		card(health({ backups: { ageSeconds: null, historyDays: 30 } }), "backups")
			.tone,
		"warning",
	);
});

test("a new station being set up offers a restore without needing a look", () => {
	for (const historyDays of [null, 29]) {
		const view = health(
			{ backups: { ageSeconds: null, historyDays } },
			{ settingUp: true },
		);
		const backups = card(view, "backups");
		assert.equal(backups.tone, "ok");
		assert.equal(backups.problem, null);
		assert.deepEqual(backups.actions, [
			{ kind: "restore-backup", primary: false },
		]);
		assert.equal(healthAttention(cardsOf(view)), null);
	}
});

test("spans read naturally", () => {
	assert.equal(formatSpan(30), "under a minute");
	assert.equal(formatSpan(12 * 60), "12 minutes");
	assert.equal(formatSpan(3 * 86_400 + 4 * 3_600), "3 days, 4 hours");
	assert.equal(formatSpan(86_400), "1 day");
});

test("an offered update warns and offers Install", () => {
	const updates = cardsOf(health({}), {
		...UP_TO_DATE,
		latest: { version: "v1.43.0" },
	}).find((each) => each.id === "updates");
	assert.equal(updates?.tone, "warning");
	assert.equal(updates?.problem?.title, "Songbook v1.43.0 is out");
	assert.deepEqual(updates?.actions, [
		{ kind: "install-update", version: "v1.43.0" },
	]);
});

test("an up-to-date station says when it last checked", () => {
	const updates = cardsOf(health({})).find((each) => each.id === "updates");
	assert.equal(updates?.figure, "Songbook v1.42.0");
	assert.deepEqual(updates?.details, ["Up to date. Checked 3 hours ago."]);
});

test("name and location are changed on Station itself", () => {
	assert.deepEqual(card(health({}), "name").actions, [
		{ kind: "edit-name", primary: false },
	]);
	assert.deepEqual(
		card(
			health({
				location: {
					state: "failing",
					latitude: 0,
					longitude: 0,
					timezone: null,
					place: null,
					timezoneFits: null,
				},
			}),
			"location",
		).actions,
		[{ kind: "edit-location", primary: true }],
	);
	assert.deepEqual(card(health({}), "backups").actions, [
		{ kind: "download-backup" },
		{ kind: "restore-backup", primary: false },
	]);
});

test("only a release install offers the automatic-updates choice", () => {
	const managed = cardsOf(health({})).find((each) => each.id === "updates");
	assert.equal(managed?.automaticUpdates, true);
	const development = healthCards(health({}), {
		...UP_TO_DATE,
		managed: false,
	}).find((each) => each.id === "updates");
	assert.equal(development?.automaticUpdates, undefined);
});

test("an install-time guess asks to be checked, in setup tones", () => {
	const view = health(
		{
			location: {
				...HEALTHY_CHECKS.location,
				state: "guessed",
				place: "Portland, Oregon, United States",
				timezoneFits: false,
			},
		},
		{ settingUp: true },
	);
	const location = card(view, "location");
	assert.equal(location.tone, "setup");
	assert.equal(location.place?.coordinates, "41.8810, −87.6270");
	assert.equal(location.problem?.title, "The station's location was guessed");
	assert.match(location.problem?.detail ?? "", /near Portland, Oregon/);
	assert.match(location.problem?.detail ?? "", /time zone, America\/Chicago,/);
	assert.deepEqual(location.actions, [
		{ kind: "edit-location", primary: true, check: true },
	]);
});

test("a confirmed location whose time zone doesn't fit warns", () => {
	const view = health({
		location: {
			...HEALTHY_CHECKS.location,
			timezone: "Europe/London",
			timezoneFits: false,
		},
	});
	const location = card(view, "location");
	assert.equal(location.tone, "warning");
	assert.equal(
		location.problem?.title,
		"The time zone doesn't fit the location",
	);
	assert.deepEqual(location.actions, [
		{ kind: "edit-location", primary: true, check: true },
	]);
	const fine = card(health({}), "location");
	assert.equal(fine.tone, "ok");
	assert.equal(fine.problem, null);
});

test("an old backup is never flagged as overdue", () => {
	const backups = card(
		health({ backups: { ageSeconds: 90 * 86_400, historyDays: 400 } }),
		"backups",
	);
	assert.equal(backups.tone, "ok");
	assert.equal(backups.problem, null);
	assert.match(backups.figure ?? "", /^Last backup /);
});

test("the backup size line gives both sizes and warns only about big downloads", () => {
	const MB = 1024 ** 2;
	assert.equal(
		backupSizeLine({ databaseBytes: 23 * MB, clipBytes: 0, clipFiles: 0 }),
		"About 23.0 MB.",
	);
	assert.equal(
		backupSizeLine({
			databaseBytes: 23 * MB,
			clipBytes: 300 * MB,
			clipFiles: 900,
		}),
		"About 323 MB with clips, 23.0 MB without.",
	);
	assert.equal(
		backupSizeLine({
			databaseBytes: 23 * MB,
			clipBytes: 3970 * MB,
			clipFiles: 45_321,
		}),
		"About 3.9 GB with clips, 23.0 MB without. Over the internet the full one can take an hour or more.",
	);
});

test("the address card only asks for something when a number could be lost", () => {
	const network = { number: "192.168.1.20", mac: "b8:27:eb:00:00:01" };
	const address = (visit: AddressVisit) => {
		const cards = cardsOf(health({}), UP_TO_DATE, visit);
		const found = cards.find((each) => each.id === "address");
		assert.ok(found);
		return { ...found, mark: healthAttention(cards)?.count ?? 0 };
	};
	const plain = address(BY_NAME).mark;
	assert.equal(
		address({ kind: "reserved", number: network.number }).mark,
		plain,
	);
	assert.equal(
		address({ kind: "checking", number: network.number }).mark,
		plain,
	);
	const works = address({ kind: "name-works", number: network.number });
	assert.equal(works.mark, plain + 1);
	assert.deepEqual(works.actions, [
		{ kind: "open-by-name", name: "songbook.local" },
	]);
	const stuck = address({ kind: "number-only", network, was: null });
	assert.equal(stuck.mark, plain + 1);
	assert.deepEqual(stuck.actions, [{ kind: "reserve-address", network }]);
});
