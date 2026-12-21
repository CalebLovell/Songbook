import assert from "node:assert/strict";
import test from "node:test";

import { placeClipMarks } from "./clip-marks.ts";

test("a full clip marks the bird's window in the middle and other birds beside it", () => {
	const marks = placeClipMarks({
		comName: "Wood Thrush",
		windows: [
			{ comName: "Wood Thrush", offsetSeconds: 3 },
			{ comName: "Northern Cardinal", offsetSeconds: -3 },
		],
		extractionSeconds: 6,
		durationSeconds: 6,
	});
	assert.deepEqual(
		marks.map(({ comName, start, end, primary }) => [
			comName,
			start,
			end,
			primary,
		]),
		[
			["Wood Thrush", 1.5, 6, true],
			["Northern Cardinal", 0, 1.5, false],
		],
	);
});

test("a clip cut short at the recording's edge marks the whole clip for the bird alone", () => {
	const marks = placeClipMarks({
		comName: "Wood Thrush",
		windows: [{ comName: "Northern Cardinal", offsetSeconds: 0 }],
		extractionSeconds: 6,
		durationSeconds: 4.5,
	});
	assert.deepEqual(
		marks.map(({ comName, start, end }) => [comName, start, end]),
		[["Wood Thrush", 0, 4.5]],
	);
});

test("birds heard in the same window stack their labels on separate rows", () => {
	const marks = placeClipMarks({
		comName: "Wood Thrush",
		windows: [
			{ comName: "Northern Cardinal", offsetSeconds: 0 },
			{ comName: "Blue Jay", offsetSeconds: 0 },
			{ comName: "Carolina Wren", offsetSeconds: 0 },
		],
		extractionSeconds: 6,
		durationSeconds: 6,
	});
	assert.deepEqual(
		marks.map((mark) => mark.row),
		[0, 1, 2],
	);
});
