import "@tanstack/react-start/server-only";

import { sqlite } from "~/db/index.ts";
import { extractedDir } from "~/lib/audio.server.ts";
import { readUnlockStatus } from "~/lib/auth.server.ts";
import {
	type BestRecording,
	bestRecordings,
	publicRecordings,
	voiceFilteredSpecies,
} from "~/lib/best-recording.server.ts";

export async function canHearEveryClip(): Promise<boolean> {
	try {
		return (await readUnlockStatus()).unlocked;
	} catch {
		return false;
	}
}

export async function hearableRecordings(
	comName?: string,
): Promise<Map<string, BestRecording>> {
	return (await hearableClips(comName)).recordings;
}

export async function hearableClips(comName?: string): Promise<{
	recordings: Map<string, BestRecording>;
	voiceFiltered: Set<string>;
}> {
	if (await canHearEveryClip()) {
		return {
			recordings: bestRecordings(sqlite, extractedDir(), comName),
			voiceFiltered: new Set(),
		};
	}
	const visible = publicRecordings(sqlite, extractedDir(), comName);
	return {
		recordings: visible.recordings,
		voiceFiltered: voiceFilteredSpecies(
			sqlite,
			extractedDir(),
			visible,
			comName,
		),
	};
}
