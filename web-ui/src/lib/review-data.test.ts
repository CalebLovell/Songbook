import assert from "node:assert/strict";
import test from "node:test";

import { recategorizedFileName } from "~/lib/review-data.ts";

test("recategorising renames a clip with the new species and keeps the rest", () => {
	assert.equal(
		recategorizedFileName(
			"Scarlet_Tanager-83-2026-07-27-songbook-06:31:18.mp3",
			"Scarlet Tanager",
			"Blue Jay",
		),
		"Blue_Jay-83-2026-07-27-songbook-06:31:18.mp3",
	);
});

test("a stream clip keeps its stream number", () => {
	assert.equal(
		recategorizedFileName(
			"Blue_Jay-83-2026-12-12-songbook-RTSP_1-06:31:18.mp3",
			"Blue Jay",
			"Cooper's Hawk",
		),
		"Coopers_Hawk-83-2026-12-12-songbook-RTSP_1-06:31:18.mp3",
	);
});

test("a dev clip, written with dashes in its time, can be renamed too", () => {
	assert.equal(
		recategorizedFileName(
			"Blue_Jay-83-2026-12-12-songbook-06-31-18.wav",
			"Blue Jay",
			"Cooper's Hawk",
		),
		"Coopers_Hawk-83-2026-12-12-songbook-06-31-18.wav",
	);
});

test("only Songbook clip names can be renamed", () => {
	for (const fileName of [
		"Blue_Jay-83-2026-12-12-birdnet-06:31:18.mp3",
		"Blue_Jay-a.mp3",
		"Blue_Jay-83-2026-12-12-songbook-06:31.mp3",
		"Blue_Jay-83-2026-12-12-songbook-RTSP_x-06:31:18.mp3",
		"Northern_Cardinal-83-2026-12-12-songbook-06:31:18.mp3",
	])
		assert.equal(
			recategorizedFileName(fileName, "Blue Jay", "Cooper's Hawk"),
			null,
			fileName,
		);
});
