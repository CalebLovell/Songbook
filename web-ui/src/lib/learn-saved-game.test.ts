import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { freshProgress } from "~/lib/learn-progress.ts";
import type { LearnRound } from "~/lib/learn-round.ts";
import {
	loadResumableGame,
	loadSavedGame,
	type SavedGame,
	saveGame,
} from "~/lib/learn-saved-game.ts";

function memoryStorage(): Storage {
	const items = new Map<string, string>();
	return {
		get length() {
			return items.size;
		},
		clear: () => items.clear(),
		getItem: (key) => items.get(key) ?? null,
		key: (index) => [...items.keys()][index] ?? null,
		removeItem: (key) => {
			items.delete(key);
		},
		setItem: (key, value) => {
			items.set(key, value);
		},
	};
}

beforeEach(() => {
	globalThis.sessionStorage = memoryStorage();
});

const round = {
	id: "round-1",
	questions: [{}, {}],
	speciesInPool: 4,
} as unknown as LearnRound;

const game: SavedGame = {
	round,
	progress: {
		...freshProgress(2),
		queue: [1],
		picked: "Turdus migratorius",
		results: [{ attempts: 1, isNamed: true }, null],
	},
};

test("a saved game comes back as it was, for its own pool only", () => {
	saveGame("rare", game);
	assert.deepEqual(loadSavedGame("rare"), game);
	assert.equal(loadSavedGame("common"), null);
});

test("a save that can't drive the game reads as none", () => {
	sessionStorage.setItem("learn-game:v3:rare", "{not json");
	assert.equal(loadSavedGame("rare"), null);

	sessionStorage.setItem(
		"learn-game:v3:rare",
		JSON.stringify({ round, progress: { ...game.progress, phase: "bored" } }),
	);
	assert.equal(loadSavedGame("rare"), null);

	saveGame("rare", { round, progress: { ...game.progress, queue: [2] } });
	assert.equal(loadSavedGame("rare"), null);
});

test("a save resumes while the pool can still deal a round", () => {
	saveGame("rare", game);
	assert.deepEqual(loadResumableGame("rare", round), game);
	assert.deepEqual(loadSavedGame("rare"), game);
});

test("a pool that can no longer deal a round forgets its save", () => {
	saveGame("rare", game);
	saveGame("common", game);
	const emptyRound = { ...round, questions: [] };
	assert.equal(loadResumableGame("rare", emptyRound), null);
	assert.equal(loadSavedGame("rare"), null);
	assert.deepEqual(loadSavedGame("common"), game);
});

test("storage that throws is treated as empty, and saving doesn't throw", () => {
	globalThis.sessionStorage = {
		...memoryStorage(),
		getItem: () => {
			throw new Error("blocked");
		},
		setItem: () => {
			throw new Error("blocked");
		},
	};
	assert.equal(loadSavedGame("rare"), null);
	assert.doesNotThrow(() => saveGame("rare", game));
});
