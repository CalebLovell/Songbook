import assert from "node:assert/strict";
import { test } from "node:test";

import {
	audioProblem,
	audioStaleAfterSeconds,
	BOOT_GRACE_SECONDS,
	checkAnalyzer,
	checkAudio,
	checkDisk,
	checkLocation,
	checkName,
	checkPower,
	checkRecordingFlow,
	describeToDo,
	dfUsedPercent,
	formatModelName,
	isSettingUp,
	parseThrottled,
	type StationReadings,
	stationToDos,
	timezoneFitsLongitude,
	timezoneOffsetHours,
} from "./health-data.ts";

const NOW = 1_800_000_000_000;
const SETTLED = BOOT_GRACE_SECONDS + 1;

const HEALTHY: StationReadings = {
	nowMs: NOW,
	uptimeSeconds: SETTLED,
	audioChangedMs: NOW - 10_000,
	recordingLengthSeconds: 15,
	audioSource: "microphone",
	recordingDevice: "default",
	microphones: [
		{ card: 1, id: "Microphone", name: "KTMicro UAC 1.0 Microphone" },
	],
	soundPeak: 0.05,
	analyzer: { loadState: "loaded", activeState: "active" },
	latitude: "45.5",
	longitude: "-75.1",
	siteName: "Maple Street Feeders",
	hostname: "songbook",
	diskUsedPercent: 45,
	purgeThreshold: 95,
	fullDiskAction: "purge",
};

test("audio is healthy while the folder keeps changing", () => {
	assert.equal(checkAudio(HEALTHY), "healthy");
});

test("audio fails once the folder goes quiet past the limit", () => {
	assert.equal(
		checkAudio({ ...HEALTHY, audioChangedMs: NOW - 301_000 }),
		"failing",
	);
});

test("a long recording length earns a longer wait before audio fails", () => {
	assert.equal(audioStaleAfterSeconds(15), 300);
	assert.equal(audioStaleAfterSeconds(60), 360);
	assert.equal(
		checkAudio({
			...HEALTHY,
			audioChangedMs: NOW - 330_000,
			recordingLengthSeconds: 60,
		}),
		"healthy",
	);
	assert.equal(
		checkAudio({
			...HEALTHY,
			audioChangedMs: NOW - 361_000,
			recordingLengthSeconds: 60,
		}),
		"failing",
	);
});

test("recording flow is unknown with no folder to read", () => {
	assert.equal(
		checkRecordingFlow({ ...HEALTHY, audioChangedMs: null }),
		"unknown",
	);
});

test("recording flow is unknown during the boot grace period", () => {
	assert.equal(
		checkRecordingFlow({
			...HEALTHY,
			audioChangedMs: NOW - 3_600_000,
			uptimeSeconds: BOOT_GRACE_SECONDS - 1,
		}),
		"unknown",
	);
});

test("audio is unknown with nothing to read", () => {
	assert.equal(
		checkAudio({
			...HEALTHY,
			audioChangedMs: null,
			microphones: null,
			soundPeak: null,
		}),
		"unknown",
	);
});

test("no microphone plugged in fails at once, even while booting", () => {
	const readings = {
		...HEALTHY,
		uptimeSeconds: 30,
		microphones: [],
		soundPeak: 0,
	};
	assert.deepEqual(audioProblem(readings), { kind: "no-microphone" });
	assert.equal(checkAudio(readings), "failing");
});

test("a stream doesn't need a microphone", () => {
	assert.equal(
		audioProblem({ ...HEALTHY, audioSource: "stream", microphones: [] }),
		null,
	);
});

test("a recording device naming a card that isn't plugged in fails", () => {
	for (const device of ["plughw:2,0", "hw:CARD=Boya,DEV=0", "dsnoop:Boya"]) {
		assert.deepEqual(audioProblem({ ...HEALTHY, recordingDevice: device }), {
			kind: "device-missing",
			device,
		});
	}
	for (const device of ["plughw:1,0", "hw:CARD=Microphone,DEV=0", "pulse"]) {
		assert.equal(audioProblem({ ...HEALTHY, recordingDevice: device }), null);
	}
});

test("digital silence fails, a quiet room doesn't", () => {
	assert.deepEqual(audioProblem({ ...HEALTHY, soundPeak: 0 }), {
		kind: "silent",
		source: "microphone",
	});
	assert.equal(audioProblem({ ...HEALTHY, soundPeak: 0.008 }), null);
});

test("silence is checked before boot grace ends", () => {
	assert.equal(
		checkAudio({ ...HEALTHY, uptimeSeconds: 30, soundPeak: 0 }),
		"failing",
	);
	assert.equal(checkAudio({ ...HEALTHY, uptimeSeconds: 30 }), "healthy");
});

test("a folder dated ahead of the clock counts as healthy", () => {
	assert.equal(
		checkAudio({ ...HEALTHY, audioChangedMs: NOW + 60_000 }),
		"healthy",
	);
});

test("the analyzer is healthy when active", () => {
	assert.equal(checkAnalyzer(HEALTHY), "healthy");
});

test("the analyzer fails when stopped or failed", () => {
	for (const activeState of ["inactive", "failed"]) {
		assert.equal(
			checkAnalyzer({
				...HEALTHY,
				analyzer: { loadState: "loaded", activeState },
			}),
			"failing",
		);
	}
});

test("the analyzer is unknown without systemctl", () => {
	assert.equal(checkAnalyzer({ ...HEALTHY, analyzer: null }), "unknown");
});

test("the analyzer is unknown when the unit isn't installed", () => {
	assert.equal(
		checkAnalyzer({
			...HEALTHY,
			analyzer: { loadState: "not-found", activeState: "inactive" },
		}),
		"unknown",
	);
});

test("the analyzer is unknown mid-restart", () => {
	for (const activeState of ["activating", "deactivating", "reloading"]) {
		assert.equal(
			checkAnalyzer({
				...HEALTHY,
				analyzer: { loadState: "loaded", activeState },
			}),
			"unknown",
		);
	}
});

test("the analyzer is unknown during the boot grace period", () => {
	assert.equal(
		checkAnalyzer({
			...HEALTHY,
			analyzer: { loadState: "loaded", activeState: "inactive" },
			uptimeSeconds: 10,
		}),
		"unknown",
	);
});

test("location is healthy when either coordinate is set", () => {
	assert.equal(checkLocation(HEALTHY), "healthy");
	assert.equal(checkLocation({ latitude: "0", longitude: "-75.1" }), "healthy");
	assert.equal(checkLocation({ latitude: "45.5", longitude: "0" }), "healthy");
});

test("location fails when both coordinates are zero, however written", () => {
	assert.equal(checkLocation({ latitude: "0", longitude: "0" }), "failing");
	assert.equal(
		checkLocation({ latitude: "0.0000", longitude: "0.0000" }),
		"failing",
	);
});

test("an install-time guess is guessed until someone confirms it", () => {
	const guess = { latitude: "45.5231", longitude: "-122.6765" };
	assert.equal(checkLocation({ ...guess, locationSource: "ip" }), "guessed");
	assert.equal(checkLocation({ ...guess, locationSource: "user" }), "healthy");
	assert.equal(checkLocation(guess), "healthy");
	assert.equal(
		checkLocation({ latitude: "0", longitude: "0", locationSource: "ip" }),
		"failing",
	);
});

test("a guessed location puts the station in setup", () => {
	const location = {
		latitude: 45.5,
		longitude: -122.7,
		timezone: "UTC",
		place: null,
		timezoneFits: null,
	};
	const name = { state: "healthy" as const, name: "Creek" };
	assert.equal(
		isSettingUp({ name, location: { ...location, state: "guessed" } }),
		true,
	);
	assert.equal(
		isSettingUp({ name, location: { ...location, state: "healthy" } }),
		false,
	);
});

test("time zone offsets follow daylight saving", () => {
	const july = Date.parse("2026-07-01T12:00:00Z");
	const january = Date.parse("2026-01-01T12:00:00Z");
	assert.equal(timezoneOffsetHours("UTC", july), 0);
	assert.equal(timezoneOffsetHours("America/Los_Angeles", july), -7);
	assert.equal(timezoneOffsetHours("America/Los_Angeles", january), -8);
	assert.equal(timezoneOffsetHours("Asia/Kolkata", july), 5.5);
	assert.equal(timezoneOffsetHours("Not/AZone", july), null);
});

test("a time zone fits a longitude within a few hours of local solar time", () => {
	assert.equal(timezoneFitsLongitude("UTC", -122.7, NOW), false);
	assert.equal(timezoneFitsLongitude("Europe/London", -87.6, NOW), false);
	assert.equal(timezoneFitsLongitude("America/Los_Angeles", -122.7, NOW), true);
	assert.equal(timezoneFitsLongitude("Asia/Shanghai", 76, NOW), true);
	assert.equal(timezoneFitsLongitude("Europe/Madrid", -8.5, NOW), true);
	assert.equal(timezoneFitsLongitude("Pacific/Kiritimati", -157.4, NOW), true);
	assert.equal(timezoneFitsLongitude("Not/AZone", 0, NOW), null);
});

test("location is unknown when the config doesn't say", () => {
	assert.equal(
		checkLocation({ latitude: undefined, longitude: undefined }),
		"unknown",
	);
	assert.equal(checkLocation({ latitude: "north", longitude: "0" }), "unknown");
});

test("the name is healthy once it differs from the hostname", () => {
	assert.equal(checkName(HEALTHY), "healthy");
});

test("an empty name is to do, and the default or hostname is flagged", () => {
	assert.equal(checkName({ ...HEALTHY, siteName: "  " }), "failing");
	assert.equal(checkName({ ...HEALTHY, siteName: "songbook" }), "default");
	assert.equal(checkName({ ...HEALTHY, siteName: "Songbook " }), "default");
	assert.equal(
		checkName({ ...HEALTHY, siteName: "songbook station" }),
		"default",
	);
});

test("the name is unknown when the config doesn't say", () => {
	assert.equal(checkName({ ...HEALTHY, siteName: undefined }), "unknown");
});

test("the disk figure follows df, leaving root's reserve out of both sides", () => {
	assert.equal(
		dfUsedPercent({ blocks: 100, bfree: 55, bavail: 50 }),
		47.368421052631575,
	);
	assert.equal(dfUsedPercent({ blocks: 0, bfree: 0, bavail: 0 }), null);
});

test("a purging disk may sit at its threshold without alarm", () => {
	assert.equal(checkDisk({ ...HEALTHY, diskUsedPercent: 94.2 }), "healthy");
	assert.equal(checkDisk({ ...HEALTHY, diskUsedPercent: 96 }), "healthy");
});

test("a purging disk fails once it runs past its threshold", () => {
	assert.equal(checkDisk({ ...HEALTHY, diskUsedPercent: 96.5 }), "failing");
});

test("a purging disk at the top threshold still alarms", () => {
	assert.equal(
		checkDisk({ ...HEALTHY, purgeThreshold: 99, diskUsedPercent: 98.5 }),
		"failing",
	);
});

test("a keeping disk warns before services stop", () => {
	const keep = { ...HEALTHY, fullDiskAction: "keep" as const };
	assert.equal(checkDisk({ ...keep, diskUsedPercent: 89 }), "healthy");
	assert.equal(checkDisk({ ...keep, diskUsedPercent: 90 }), "failing");
});

test("the disk is unknown without a figure or a threshold", () => {
	assert.equal(checkDisk({ ...HEALTHY, diskUsedPercent: null }), "unknown");
	assert.equal(checkDisk({ ...HEALTHY, purgeThreshold: null }), "unknown");
});

test("a healthy station has nothing to do", () => {
	assert.deepEqual(stationToDos(HEALTHY), []);
});

test("unknown readings never count as to-dos", () => {
	assert.deepEqual(
		stationToDos({
			...HEALTHY,
			audioChangedMs: null,
			analyzer: null,
			latitude: undefined,
			longitude: undefined,
			siteName: undefined,
			diskUsedPercent: null,
			purgeThreshold: null,
		}),
		[],
	);
});

test("every failing check is listed", () => {
	const toDos = stationToDos({
		...HEALTHY,
		audioChangedMs: NOW - 3_600_000,
		analyzer: { loadState: "loaded", activeState: "failed" },
		latitude: "0",
		longitude: "0",
		siteName: "",
		diskUsedPercent: 98.2,
	});
	assert.deepEqual(toDos, [
		{ kind: "location" },
		{ kind: "audio", problem: { kind: "stopped" } },
		{ kind: "analyzer" },
		{ kind: "disk", usedPercent: 99, threshold: 95, action: "purge" },
		{ kind: "name" },
	]);
});

test("a keeping disk names the line where recording stops", () => {
	const disk = describeToDo({
		kind: "disk",
		usedPercent: 91,
		threshold: 95,
		action: "keep",
	});
	assert.match(disk.detail, /91%/);
	assert.match(disk.detail, /stops recording at 95%/);
});

test("vcgencmd's throttle bits become power now and since boot", () => {
	assert.deepEqual(parseThrottled("throttled=0x0\n"), {
		now: false,
		sinceBoot: false,
	});
	assert.deepEqual(parseThrottled("throttled=0x50005\n"), {
		now: true,
		sinceBoot: true,
	});
	assert.deepEqual(parseThrottled("throttled=0x50000\n"), {
		now: false,
		sinceBoot: true,
	});
	assert.equal(parseThrottled("error"), null);
});

test("power is low now before it dipped earlier", () => {
	assert.equal(checkPower(null), "unknown");
	assert.equal(checkPower({ now: false, sinceBoot: false }), "steady");
	assert.equal(checkPower({ now: false, sinceBoot: true }), "dipped");
	assert.equal(checkPower({ now: true, sinceBoot: true }), "low");
});

test("the station's model file reads as a model name", () => {
	assert.equal(
		formatModelName("BirdNET+_V3.0_Global_12K_FP16_pruned"),
		"BirdNET+ V3.0 (pruned)",
	);
	assert.equal(
		formatModelName("BirdNET+_V3.0_Global_12K_FP16"),
		"BirdNET+ V3.0",
	);
	assert.equal(formatModelName("Some Other Model"), "Some Other Model");
	assert.equal(formatModelName("custom_model"), "custom model");
	assert.equal(formatModelName(undefined), null);
});
