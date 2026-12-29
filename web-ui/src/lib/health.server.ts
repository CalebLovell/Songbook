import "@tanstack/react-start/server-only";

import { readFile, stat, statfs } from "node:fs/promises";
import { hostname, uptime } from "node:os";

import { min, sql } from "drizzle-orm";

import { db } from "~/db/index.ts";
import { detections } from "~/db/schema.ts";
import { clipsDir } from "~/lib/audio.server.ts";
import { readMicrophones, readSoundPeak } from "~/lib/audio-input.server.ts";
import { readLastBackupMs } from "~/lib/backup-log.server.ts";
import { stationDataPaths } from "~/lib/data-backup.server.ts";
import { isDemo } from "~/lib/demo.server.ts";
import {
	audioProblem,
	checkAnalyzer,
	checkAudio,
	checkDisk,
	checkLocation,
	checkName,
	checkPower,
	dfUsedPercent,
	formatModelName,
	isSettingUp,
	peakDb,
	type ServiceState,
	type StationChecks,
	type StationHealth,
	type StationReadings,
	stationToDos,
	timezoneFitsLongitude,
} from "~/lib/health-data.ts";
import { readPiReadings } from "~/lib/pi-readings.server.ts";
import { currentTimezone } from "~/lib/settings.server.ts";
import {
	parseStationConfig,
	resolveSettingsPath,
} from "~/lib/settings-config.server.ts";
import { readStationAddress } from "~/lib/station-address.server.ts";
import { incomingDir } from "~/lib/station-paths.server.ts";
import { readAnalyzerState } from "~/lib/station-status.server.ts";

const DEFAULT_RECORDING_LENGTH_SECONDS = 15;
const DEFAULT_PURGE_THRESHOLD = 95;

type DiskReading = { usedPercent: number | null; freeBytes: number | null };

async function readDisk(): Promise<DiskReading> {
	try {
		const disk = await statfs(clipsDir());
		return {
			usedPercent: dfUsedPercent(disk),
			freeBytes: disk.bavail * disk.bsize,
		};
	} catch {
		return { usedPercent: null, freeBytes: null };
	}
}

async function readConfig(): Promise<Record<string, string> | null> {
	try {
		return parseStationConfig(await readFile(resolveSettingsPath(), "utf8"));
	} catch {
		return null;
	}
}

async function incomingChangedMs(): Promise<number | null> {
	try {
		return (await stat(incomingDir())).mtimeMs;
	} catch {
		return null;
	}
}

async function lastBackupMs(): Promise<number | null> {
	try {
		return await readLastBackupMs(stationDataPaths());
	} catch {
		return null;
	}
}

async function detectionHistoryDays(): Promise<number | null> {
	try {
		const [row] = await db
			.select({
				days: sql<
					number | null
				>`cast(julianday('now', 'localtime') - julianday(${min(detections.Date)}) as integer)`,
			})
			.from(detections);
		return row?.days ?? null;
	} catch {
		return null;
	}
}

function positiveNumber(value: string | undefined, fallback: number) {
	const parsed = Number(value);
	return value && Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function finiteNumber(value: string | undefined): number | null {
	const parsed = Number(value);
	return value !== undefined && value.trim() !== "" && Number.isFinite(parsed)
		? parsed
		: null;
}

function secondsSince(nowMs: number, thenMs: number | null): number | null {
	return thenMs === null
		? null
		: Math.max(0, Math.round((nowMs - thenMs) / 1000));
}

async function readTimezone(): Promise<string | null> {
	try {
		return await currentTimezone();
	} catch {
		return null;
	}
}

function analyzerRunningSeconds(
	analyzer: ServiceState | null,
	uptimeSeconds: number,
): number | null {
	if (analyzer?.activeState !== "active" || !analyzer.activeEnterMonotonicUs)
		return null;
	return Math.max(
		0,
		Math.round(uptimeSeconds - analyzer.activeEnterMonotonicUs / 1_000_000),
	);
}

async function readStationHardware() {
	const [disk, audioChangedMs, microphones, soundPeak, analyzer, pi, backupMs] =
		await Promise.all([
			readDisk(),
			incomingChangedMs(),
			readMicrophones(),
			readSoundPeak(incomingDir()),
			readAnalyzerState(),
			readPiReadings(),
			lastBackupMs(),
		]);
	return {
		disk,
		audioChangedMs,
		microphones,
		soundPeak,
		analyzer,
		pi,
		backupMs,
	};
}

const DEMO_UPTIME_SECONDS = 9 * 86_400 + 4 * 3_600;

/** The demo station has no Pi behind it, so it shows a healthy one: a USB
 * microphone that's listening, BirdNET running since boot, steady power,
 * room on the card and a backup from a few days ago. */
function demoStationReadings(
	nowMs: number,
): Awaited<ReturnType<typeof readStationHardware>> {
	return {
		disk: { usedPercent: 23, freeBytes: 88_000_000_000 },
		audioChangedMs: nowMs - 4_000,
		microphones: [{ card: 1, id: "Device", name: "USB PnP Sound Device" }],
		soundPeak: 0.12,
		analyzer: {
			loadState: "loaded",
			activeState: "active",
			activeEnterMonotonicUs: 40 * 1_000_000,
		},
		pi: { underVoltage: { now: false, sinceBoot: false } },
		backupMs: nowMs - 3 * 86_400_000,
	};
}

export async function loadStationHealth({
	uptimeSeconds = uptime(),
	nowMs = Date.now(),
}: {
	uptimeSeconds?: number;
	nowMs?: number;
} = {}): Promise<StationHealth> {
	const config = await readConfig();
	const [historyDays, timezone, address] = await Promise.all([
		detectionHistoryDays(),
		readTimezone(),
		readStationAddress(config?.RESERVED_ADDRESS),
	]);
	if (isDemo()) uptimeSeconds = DEMO_UPTIME_SECONDS;
	const {
		disk,
		audioChangedMs,
		microphones,
		soundPeak,
		analyzer,
		pi,
		backupMs,
	} = isDemo() ? demoStationReadings(nowMs) : await readStationHardware();
	const readings: StationReadings = {
		nowMs,
		uptimeSeconds,
		audioChangedMs,
		recordingLengthSeconds: positiveNumber(
			config?.RECORDING_LENGTH,
			DEFAULT_RECORDING_LENGTH_SECONDS,
		),
		audioSource: config?.RTSP_STREAM?.trim() ? "stream" : "microphone",
		recordingDevice: config?.REC_CARD ?? "default",
		microphones,
		soundPeak,
		analyzer,
		latitude: config?.LATITUDE,
		longitude: config?.LONGITUDE,
		locationSource: config?.LOCATION_SOURCE,
		siteName: config?.SITE_NAME,
		hostname: hostname(),
		diskUsedPercent: disk.usedPercent,
		purgeThreshold: config
			? positiveNumber(config.PURGE_THRESHOLD, DEFAULT_PURGE_THRESHOLD)
			: null,
		fullDiskAction: config?.FULL_DISK === "keep" ? "keep" : "purge",
	};
	const latitude = finiteNumber(config?.LATITUDE);
	const longitude = finiteNumber(config?.LONGITUDE);
	const locationState = checkLocation(readings);
	const checks: StationChecks = {
		uptimeSeconds: Math.round(uptimeSeconds),
		audio: {
			state: checkAudio(readings),
			ageSeconds: secondsSince(nowMs, audioChangedMs),
			source: readings.audioSource,
			microphones,
			peakDb: peakDb(soundPeak),
			problem: audioProblem(readings),
		},
		analyzer: {
			state: checkAnalyzer(readings),
			runningSeconds: analyzerRunningSeconds(analyzer, uptimeSeconds),
			model: formatModelName(config?.MODEL),
		},
		name: {
			state: checkName(readings),
			name: config?.SITE_NAME?.trim() || null,
		},
		address,
		location: {
			state: locationState,
			latitude,
			longitude,
			timezone,
			place:
				locationState === "guessed"
					? config?.LOCATION_PLACE?.trim() || null
					: null,
			timezoneFits:
				timezone && longitude !== null && locationState !== "failing"
					? timezoneFitsLongitude(timezone, longitude, nowMs)
					: null,
		},
		power: { state: checkPower(pi.underVoltage) },
		backups: { ageSeconds: secondsSince(nowMs, backupMs), historyDays },
		storage: {
			state: checkDisk(readings),
			usedPercent: disk.usedPercent,
			freeBytes: disk.freeBytes,
			threshold: readings.purgeThreshold,
			action: readings.fullDiskAction,
		},
	};
	return {
		diskUsedPercent: disk.usedPercent,
		toDos: stationToDos(readings),
		checks,
		settingUp: isSettingUp(checks),
	};
}
