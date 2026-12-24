/**
 * Draws the pictures a display has to carry itself, because it can't reach the
 * station to ask for them. Run from web-ui with each board's screen, as in its
 * section of displays/platformio.ini:
 *
 *     npx tsx scripts/render-display-messages.ts waveshare-4-3 800 480 color
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";

import { type CollagePainting, collageBirdsFrom } from "~/lib/collage-birds.ts";
import { drawMessage, packPixels } from "~/lib/display-image.ts";
import { encodePng } from "~/lib/display-raster.ts";
import { displayRequestSchema } from "~/lib/display-request.ts";
import { paintingStem } from "~/lib/illustrations.ts";
import { webpReader } from "~/lib/webp.ts";

const MESSAGES = {
	offline: {
		bird: "Zenaida macroura",
		title: "Station offline",
		notes: ["Check the station’s power and Wi-Fi"],
	},
	setup: {
		bird: "Cardinalis cardinalis",
		title: "Set up this display",
		notes: [
			"On your phone, join the Wi-Fi network",
			"Songbook Display",
			"No page opens? Go to 192.168.4.1",
		],
	},
	connecting: {
		bird: "Poecile atricapillus",
		title: "Connecting",
		notes: ["Finding your station on the Wi-Fi"],
	},
};

const readWebp = webpReader(() =>
	readFile("node_modules/@jsquash/webp/codec/dec/webp_dec.wasm"),
);
const load = async ({ imageUrl }: CollagePainting) =>
	readWebp(
		await readFile(`public/illustrations/${paintingStem(imageUrl)}.webp`),
	);

/** Each run of one value as its bytes, then its length as two more, low first. */
function runLengths(pixels: Buffer, bytesEach: number): Buffer {
	const runs: number[] = [];
	for (let at = 0; at < pixels.length; ) {
		const value = pixels.subarray(at, at + bytesEach);
		let length = 0;
		while (
			at < pixels.length &&
			length < 0xffff &&
			value.equals(pixels.subarray(at, at + bytesEach))
		) {
			length++;
			at += bytesEach;
		}
		runs.push(...value, length & 255, length >> 8);
	}
	return Buffer.from(runs);
}

const [board, width, height, colors] = process.argv.slice(2);
if (!board || !width || !height)
	throw new Error("Give a board name, a width, a height, and color, gray or ink");
const screen = displayRequestSchema.parse({ width, height, colors });
const out = `../displays/messages/${board}`;
await mkdir(out, { recursive: true });
for (const [name, message] of Object.entries(MESSAGES)) {
	const [bird] = collageBirdsFrom([
		{ comName: "", sciName: message.bird, count: 1 },
	]);
	const { title, notes } = message;
	const picture = await drawMessage(screen, bird.perched, title, notes, load);
	const pixels = packPixels(picture, screen.colors);
	const bytesEach = screen.colors === "color" ? 2 : 1;
	await writeFile(`${out}/${name}.rle`, runLengths(pixels, bytesEach));
	await writeFile(`${out}/${name}.png`, encodePng(picture, screen.colors));
}
