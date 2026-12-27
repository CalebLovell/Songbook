import assert from "node:assert/strict";
import { test } from "node:test";

import {
	freshProgress,
	type GameProgress,
	progressAfterAdvance,
	progressAfterCheck,
	progressAfterPick,
} from "~/lib/learn-progress.ts";

const ANSWER = "Turdus migratorius";
const WRONG = "Cardinalis cardinalis";

const answered = (progress: GameProgress, picked: string) =>
	progressAfterCheck(progressAfterPick(progress, picked), ANSWER);

test("a pick can change until it is checked", () => {
	const first = progressAfterPick(freshProgress(3), WRONG);
	assert.equal(first.picked, WRONG);
	assert.deepEqual(first.results, [null, null, null]);

	const second = progressAfterPick(first, ANSWER);
	assert.equal(second.picked, ANSWER);

	const checked = progressAfterCheck(second, ANSWER);
	assert.equal(progressAfterPick(checked, WRONG), checked);
	assert.equal(progressAfterCheck(checked, ANSWER), checked);
});

test("checking needs a pick, and advancing needs a check", () => {
	const fresh = freshProgress(3);
	assert.equal(progressAfterCheck(fresh, ANSWER), fresh);
	assert.equal(progressAfterAdvance(fresh), fresh);
});

test("a right answer leaves the queue", () => {
	const next = progressAfterAdvance(answered(freshProgress(3), ANSWER));
	assert.deepEqual(next, {
		phase: "picking",
		queue: [1, 2],
		picked: null,
		results: [{ attempts: 1, isNamed: true }, null, null],
	});
});

test("a missed bird comes back at the end and counts every try", () => {
	let progress = progressAfterAdvance(answered(freshProgress(2), WRONG));
	assert.deepEqual(progress.queue, [1, 0]);
	assert.deepEqual(progress.results[0], { attempts: 1, isNamed: false });

	progress = progressAfterAdvance(answered(progress, ANSWER));
	progress = progressAfterAdvance(answered(progress, ANSWER));
	assert.equal(progress.phase, "finished");
	assert.deepEqual(progress.results, [
		{ attempts: 2, isNamed: true },
		{ attempts: 1, isNamed: true },
	]);
});

test("the round can't finish on a miss", () => {
	const progress = progressAfterAdvance(answered(freshProgress(1), WRONG));
	assert.equal(progress.phase, "picking");
	assert.deepEqual(progress.queue, [0]);
});
