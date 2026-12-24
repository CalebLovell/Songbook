import assert from "node:assert/strict";
import { test } from "node:test";

import { DisplayPictures } from "~/lib/display-pictures.ts";

function counting() {
	const clock = { now: 0 };
	const drawn: string[] = [];
	const pictures = new DisplayPictures<string, string>(
		async (screen) => {
			drawn.push(screen);
			return { key: "", image: screen };
		},
		() => clock.now,
	);
	return { clock, drawn, pictures };
}

test("displays of one size share a drawing until it is 30 seconds old", async () => {
	const { clock, drawn, pictures } = counting();
	await pictures.read("a", "a");
	await pictures.read("a", "a");
	assert.equal(drawn.length, 1);
	clock.now = 30_000;
	await pictures.read("a", "a");
	assert.equal(drawn.length, 2);
});

test("asking for endless new sizes is refused, and known ones still work", async () => {
	const { clock, drawn, pictures } = counting();
	const asked = Array.from({ length: 50 }, (_, i) =>
		pictures.read(`${i}`, `${i}`),
	);
	assert.equal(asked.filter(Boolean).length, 3);
	assert.equal(await pictures.read("0", "0"), "0");
	await Promise.all(asked);
	assert.equal(drawn.length, 3);
	clock.now = 5_000;
	assert.ok(pictures.read("later", "later"));
});

test("a failed drawing is tried again", async () => {
	let tries = 0;
	const pictures = new DisplayPictures<string, string>(async () => {
		if (++tries === 1) throw new Error("no");
		return { key: "", image: "yes" };
	});
	await assert.rejects(pictures.read("a", "a") ?? Promise.resolve());
	assert.equal(await pictures.read("a", "a"), "yes");
});
