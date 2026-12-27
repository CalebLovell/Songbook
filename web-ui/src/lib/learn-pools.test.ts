import assert from "node:assert/strict";
import test from "node:test";

import {
	COMMON_FLOOR,
	commonMinimum,
	familiarityPool,
	learnPoolDescriptions,
} from "~/lib/learn-pools.ts";

test("rare is the app's rare cutoff, common starts at commonMin, uncommon between", () => {
	const thresholds = { rareMax: 5, commonMin: 40 };
	assert.equal(familiarityPool(1, thresholds), "rare");
	assert.equal(familiarityPool(5, thresholds), "rare");
	assert.equal(familiarityPool(6, thresholds), "uncommon");
	assert.equal(familiarityPool(39, thresholds), "uncommon");
	assert.equal(familiarityPool(40, thresholds), "common");
});

test("common is the most-heard third of the species past rare", () => {
	const counts = [3, 4, 900, 400, 120, 60, 30, 25, 22, 21, 8, 7];
	assert.equal(commonMinimum(counts, 5), 60);
});

test("species tied at the cutoff are all common", () => {
	assert.equal(commonMinimum([50, 50, 50, 10, 10, 10], 5), 50);
});

test("a young station's common pool needs at least the floor", () => {
	assert.equal(commonMinimum([12, 9, 7, 2, 1], 5), COMMON_FLOOR);
	assert.equal(commonMinimum([], 5), COMMON_FLOOR);
	assert.equal(commonMinimum([1, 2, 3], 5), COMMON_FLOOR);
});

test("a rare cutoff past the floor pushes common up rather than overlapping it", () => {
	assert.equal(commonMinimum([30, 28, 25], 150), 151);
});

test("each pool's line states the cutoffs in use", () => {
	const lines = learnPoolDescriptions({ rareMax: 5, commonMin: 1060 });
	assert.equal(lines.common, "Heard 1,060 times or more");
	assert.equal(lines.uncommon, "Heard 6 to 1,059 times");
	assert.equal(lines.rare, "Heard 5 times or fewer");
});

test("an empty uncommon range says so, and a range of one names one number", () => {
	assert.equal(
		learnPoolDescriptions({ rareMax: 150, commonMin: 151 }).uncommon,
		"None at this station yet",
	);
	assert.equal(
		learnPoolDescriptions({ rareMax: 18, commonMin: 20 }).uncommon,
		"Heard 19 times",
	);
});
