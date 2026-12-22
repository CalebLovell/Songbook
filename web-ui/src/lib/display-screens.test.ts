import assert from "node:assert/strict";
import { test } from "node:test";

import {
	displayTouchSchema,
	HOME,
	placeFrom,
	placeName,
	touched,
} from "~/lib/display-screens.ts";

const drawn = (pages = 3, at = null) => ({
	place: HOME,
	pages,
	placeAt: () => at,
});

test("a place's name reads back as the same place", () => {
	for (const name of ["birds", "list", "list.2", "activity.1~blue-jay"])
		assert.equal(placeName(placeFrom(name)), name);
});

test("an unknown name is home", () => {
	assert.deepEqual(placeFrom("garden.2"), HOME);
	assert.deepEqual(placeFrom(undefined), HOME);
	assert.deepEqual(placeFrom("list.1~Blue Jay"), HOME);
});

test("swiping left moves right through the views and stops at the end", () => {
	const swipe = (name: string) =>
		placeName(
			touched(placeFrom(name), { kind: "swipe", toward: "left" }, drawn()),
		);
	assert.equal(swipe("birds"), "list");
	assert.equal(swipe("list.2"), "activity");
	assert.equal(swipe("activity"), "activity");
});

test("a sideways swipe on a bird goes back to where it was opened", () => {
	const back = touched(
		placeFrom("list.1~blue-jay"),
		{ kind: "swipe", toward: "right" },
		drawn(),
	);
	assert.equal(placeName(back), "list.1");
});

test("swiping up and down pages within the view's pages", () => {
	const page = (name: string, toward: "up" | "down") =>
		placeName(touched(placeFrom(name), { kind: "swipe", toward }, drawn(3)));
	assert.equal(page("list", "up"), "list.1");
	assert.equal(page("list.2", "up"), "list.2");
	assert.equal(page("list", "down"), "list");
});

test("a tap goes where the screen says, or stays", () => {
	const bird = { view: "list" as const, page: 0, bird: "blue-jay" };
	const tap = { kind: "tap" as const, x: 10, y: 10 };
	assert.equal(touched(HOME, tap, { ...drawn(), placeAt: () => bird }), bird);
	assert.equal(touched(HOME, tap, drawn()), HOME);
});

test("buttons step through each view's pages, round the views, and back from a bird", () => {
	const step = (name: string, by: 1 | -1, pages = 3) =>
		placeName(touched(placeFrom(name), { kind: "step", by }, drawn(pages)));
	assert.equal(step("birds", 1, 1), "list");
	assert.equal(step("list", 1), "list.1");
	assert.equal(step("list.2", 1), "activity");
	assert.equal(step("activity.2", 1), "birds");
	assert.equal(step("list.1", -1), "list");
	assert.equal(step("list", -1), "birds");
	// Drawn as its last page, however many there are.
	assert.equal(step("birds", -1, 1), "activity.999");
	assert.equal(step("list.1~blue-jay", 1), "list.1");
});

test("touches are read from the query", () => {
	assert.deepEqual(displayTouchSchema.parse("previous"), {
		kind: "step",
		by: -1,
	});
	assert.deepEqual(displayTouchSchema.parse("tap.12.340"), {
		kind: "tap",
		x: 12,
		y: 340,
	});
	assert.deepEqual(displayTouchSchema.parse("up"), {
		kind: "swipe",
		toward: "up",
	});
	assert.equal(displayTouchSchema.safeParse("tap.1").success, false);
});
