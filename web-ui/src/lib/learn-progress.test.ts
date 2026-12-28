import assert from "node:assert/strict";
import { test } from "node:test";

import {
	FRESH_PROGRESS,
	type GameProgress,
	progressAfterAdvance,
	progressAfterCheck,
	progressAfterPick,
	rightCount,
} from "~/lib/learn-progress.ts";

const ANSWER = "Turdus migratorius";
const WRONG = "Cardinalis cardinalis";

const answered = (progress: GameProgress, picked: string) =>
	progressAfterCheck(progressAfterPick(progress, picked), ANSWER);

test("a pick can change until it is checked", () => {
	const first = progressAfterPick(FRESH_PROGRESS, WRONG);
	assert.equal(first.picked, WRONG);
	assert.deepEqual(first.results, []);

	const second = progressAfterPick(first, ANSWER);
	assert.equal(second.picked, ANSWER);

	const checked = progressAfterCheck(second, ANSWER);
	assert.equal(progressAfterPick(checked, WRONG), checked);
	assert.equal(progressAfterCheck(checked, ANSWER), checked);
});

test("checking needs a pick, and advancing needs a check", () => {
	const fresh = FRESH_PROGRESS;
	assert.equal(progressAfterCheck(fresh, ANSWER), fresh);
	assert.equal(progressAfterAdvance(fresh, 3), fresh);
});

test("every bird gets one try, right or wrong", () => {
	const missed = progressAfterAdvance(answered(FRESH_PROGRESS, WRONG), 2);
	assert.deepEqual(missed, {
		phase: "picking",
		index: 1,
		picked: null,
		results: [false],
	});

	const finished = progressAfterAdvance(answered(missed, ANSWER), 2);
	assert.equal(finished.phase, "finished");
	assert.deepEqual(finished.results, [false, true]);
	assert.equal(rightCount(finished.results), 1);
});
