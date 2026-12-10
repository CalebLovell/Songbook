import assert from "node:assert/strict";
import { test } from "node:test";

import type { ShareImageSection } from "~/lib/share-image.ts";
import {
	planSections,
	type SectionOp,
	type SectionsArea,
} from "~/lib/share-image-sections.ts";

// Close to Georgia semibold: about half an em per letter.
const measure = (text: string, size: number) => text.length * size * 0.55;

const AREA: SectionsArea = { left: 96, top: 300, width: 888, height: 1524 };

const NAMES = [
	"Blue Jay",
	"House Finch",
	"Carolina Wren",
	"Northern Cardinal",
	"Red-shouldered Hawk",
	"White-breasted Nuthatch",
	"Ruby-throated Hummingbird",
	"Eastern Bluebird",
	"American Goldfinch",
	"Downy Woodpecker",
	"Cedar Waxwing",
	"Barred Owl",
];

const section = (
	label: string,
	count: number,
	from = 0,
): ShareImageSection => ({
	label,
	total: count,
	birds: Array.from({ length: count }, (_, i) => ({
		comName: `${NAMES[(from + i) % NAMES.length]} ${from + i}`,
		art: {
			kind: "photo" as const,
			url: `/bird-${from + i}.webp`,
		},
	})),
});

const plan = (sections: ShareImageSection[], area = AREA) =>
	planSections(sections, area, measure);

const pictures = (ops: SectionOp[]) => ops.filter((op) => op.kind === "art");
const listed = (ops: SectionOp[]) =>
	ops.flatMap((op) => (op.kind === "names" ? op.lines.flat() : []));

function assertInside(ops: SectionOp[], area = AREA) {
	for (const op of ops) {
		const y = op.kind === "art" ? op.box.y + op.box.height : op.y;
		assert.ok(
			y >= area.top && y <= area.top + area.height,
			`${op.kind} at ${y}`,
		);
	}
}

test("a light day pictures every bird, each section headed", () => {
	const sections = [
		section("New", 1),
		section("Returned", 2, 1),
		section("Vocal", 1, 3),
	];
	const { ops, lists } = plan(sections);
	assert.deepEqual(lists, []);
	assert.equal(pictures(ops).length, 4);
	assert.deepEqual(
		ops.flatMap((op) =>
			op.kind === "heading" ? [`${op.total} ${op.label}`] : [],
		),
		["1 New", "2 Returned", "1 Vocal"],
	);
	assertInside(ops);
});

test("one huge section becomes a list while the small ones keep their paintings", () => {
	const sections = [
		section("New", 1),
		section("Rare", 1, 1),
		section("Returned", 45, 2),
		section("Regular", 1, 70),
	];
	const { ops, lists } = plan(sections);
	assert.deepEqual(lists, [2]);
	assert.equal(pictures(ops).length, 3);
	assert.equal(listed(ops).length, 45);
	assertInside(ops);
});

test("with seven big sections every one is a list", () => {
	const sections = Array.from({ length: 7 }, (_, i) =>
		section(`S${i}`, 20, i * 20),
	);
	const { ops, lists, height } = plan(sections);
	assert.deepEqual(lists, [0, 1, 2, 3, 4, 5, 6]);
	assert.equal(pictures(ops).length, 0);
	assert.ok(height <= AREA.height);
	assertInside(ops);
});

test("of two sections the same size, the less notable becomes the list", () => {
	const sections = [section("New", 12), section("Regular", 12, 12)];
	let found: number[] = [];
	for (let height = 1600; height > 300 && found.length === 0; height -= 20)
		found = plan(sections, { ...AREA, height }).lists;
	assert.deepEqual(found, [1]);
});

test("names are never cut short", () => {
	const sections = [
		section("New", 6),
		section("Returned", 10, 6),
		section("Regular", 9, 3),
	];
	for (const height of [1524, 1100, 800]) {
		const { ops } = plan(sections, { ...AREA, height });
		for (const op of ops) {
			if (op.kind === "name") assert.doesNotMatch(op.text, /…/);
			if (op.kind === "name")
				assert.ok(measure(op.text, op.size) <= AREA.width, op.text);
		}
	}
});

test("past what a card can hold, the least notable list ends with a count", () => {
	const sections = Array.from({ length: 7 }, (_, i) =>
		section(`S${i}`, 40, i * 40),
	);
	const { ops, height } = plan(sections, { ...AREA, height: 1200 });
	const names = listed(ops);
	assert.ok(height <= 1200);
	assert.ok(names.some((name) => /^and \d+ more$/.test(name)));
	assert.ok(names.includes(sections[0].birds[0].comName));
});
