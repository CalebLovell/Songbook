import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import type { CollagePainting } from "~/lib/collage-birds.ts";
import { collageBirdsFrom } from "~/lib/collage-birds.ts";
import type { DisplayDay } from "~/lib/display-day.ts";
import {
	type DisplayScreen,
	drawDay,
	drawMessage,
	packPixels,
} from "~/lib/display-image.ts";
import { encodePng, unpackPixels } from "~/lib/display-raster.ts";
import { paintingStem } from "~/lib/illustrations.ts";
import { webpReader } from "~/lib/webp.ts";

const readWebp = webpReader(() =>
	readFile("node_modules/@jsquash/webp/codec/dec/webp_dec.wasm"),
);
const load = async ({ imageUrl }: CollagePainting) =>
	readWebp(
		await readFile(`public/illustrations/${paintingStem(imageUrl)}.webp`),
	);

const day: DisplayDay = {
	day: "today",
	species: [
		{ comName: "Blue Jay", sciName: "Cyanocitta cristata", count: 1233 },
		{ comName: "Barred Owl", sciName: "Strix varia", count: 1 },
	],
};
const SCREENS: DisplayScreen[] = [
	{ width: 250, height: 122, colors: "ink" },
	{ width: 400, height: 300, colors: "ink" },
	{ width: 480, height: 800, colors: "ink" },
	{ width: 800, height: 480, colors: "gray" },
	{ width: 250, height: 122, colors: "gray" },
	{ width: 800, height: 480, colors: "color" },
	{ width: 240, height: 320, colors: "color" },
	{ width: 1280, height: 800, colors: "color" },
];

for (const screen of SCREENS) {
	const { width, height, colors } = screen;
	test(`draws the day for ${width} by ${height} in ${colors}`, async () => {
		const picture = await drawDay(screen, day, load);
		assert.deepEqual([picture.width, picture.height], [width, height]);
		const pixels = packPixels(picture, colors);
		if (colors === "ink") {
			assert.ok(picture.rgb.every((v) => v === 0 || v === 255));
			assert.equal(pixels.length, Math.ceil(width / 8) * height);
		} else if (colors === "gray") {
			assert.equal(pixels.length, Math.ceil(width / 4) * height);
			const back = unpackPixels(pixels, width, height, colors);
			assert.ok(back.rgb.every((v, i) => Math.abs(v - picture.rgb[i]) <= 43));
		} else {
			assert.equal(pixels.length, width * height * 2);
		}
		const png = encodePng(picture, colors);
		assert.deepEqual(
			[png.readUInt32BE(16), png.readUInt32BE(20)],
			[width, height],
		);
		assertClearEdge(picture);
	});

	test(`a message fits ${width} by ${height} in ${colors}`, async () => {
		const [bird] = collageBirdsFrom(day.species);
		const notes = ["On your phone, join the Wi-Fi network", "Songbook Display"];
		const title = "Set up this display";
		assertClearEdge(
			await drawMessage(screen, bird.perched, title, notes, load),
		);
	});
}

test("a day of birds without paintings still says how many", async () => {
	const unpainted: DisplayDay = {
		day: "yesterday",
		species: [{ comName: "Nobody", sciName: "Nulla avis", count: 1 }],
	};
	for (const screen of SCREENS) {
		const picture = await drawDay(screen, unpainted, load);
		assert.ok(new Set(picture.rgb).size > 1);
	}
});

/** Nothing is cut off: the outermost pixels are all bare background. */
function assertClearEdge({
	width,
	height,
	rgb,
}: {
	width: number;
	height: number;
	rgb: ArrayLike<number>;
}) {
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			if (x > 0 && y > 0 && x < width - 1 && y < height - 1) continue;
			const at = (y * width + x) * 3;
			assert.equal(rgb[at], rgb[0], `something touches the edge at ${x},${y}`);
		}
	}
}
