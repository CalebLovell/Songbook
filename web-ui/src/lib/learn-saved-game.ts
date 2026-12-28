import type { LearnPool } from "~/lib/learn-pools.ts";
import type { GameProgress } from "~/lib/learn-progress.ts";
import type { LearnRound } from "~/lib/learn-round.ts";

export type SavedGame = { round: LearnRound; progress: GameProgress };

const KEY_PREFIX = "learn-game:v4:";
const PHASES: readonly unknown[] = ["picking", "checked", "finished"];

function isSavedGame(value: unknown): value is SavedGame {
	if (typeof value !== "object" || value === null) return false;
	const { round, progress } = value as Partial<SavedGame>;
	return (
		typeof round?.id === "string" &&
		Array.isArray(round.questions) &&
		round.questions.length > 0 &&
		PHASES.includes(progress?.phase) &&
		Array.isArray(progress?.results) &&
		progress.index in round.questions &&
		progress.results.length ===
			progress.index + (progress.phase === "picking" ? 0 : 1)
	);
}

export function loadSavedGame(pool: LearnPool): SavedGame | null {
	try {
		const raw = sessionStorage.getItem(KEY_PREFIX + pool);
		if (!raw) return null;
		const parsed: unknown = JSON.parse(raw);
		return isSavedGame(parsed) ? parsed : null;
	} catch {
		return null;
	}
}

export function loadResumableGame(
	pool: LearnPool,
	dealt: LearnRound,
): SavedGame | null {
	if (dealt.questions.length > 0) return loadSavedGame(pool);
	forgetGame(pool);
	return null;
}

export function saveGame(pool: LearnPool, game: SavedGame) {
	try {
		sessionStorage.setItem(KEY_PREFIX + pool, JSON.stringify(game));
	} catch {}
}

export function forgetGame(pool: LearnPool) {
	try {
		sessionStorage.removeItem(KEY_PREFIX + pool);
	} catch {}
}
