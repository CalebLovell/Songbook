import "@tanstack/react-start/server-only";

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import wasmDataUrl from "@jsquash/webp/codec/dec/webp_dec.wasm?inline";

import { type CollagePainting, collageBirdsFrom } from "~/lib/collage-birds.ts";
import { readDisplayDay } from "~/lib/display-day.server.ts";
import {
	type DisplayScreen,
	drawDay,
	drawMessage,
	packPixels,
} from "~/lib/display-image.ts";
import { DisplayPictures } from "~/lib/display-pictures.ts";
import { encodePng } from "~/lib/display-raster.ts";
import { NO_BIRDS_YET } from "~/lib/display-text.ts";
import { paintingStem } from "~/lib/illustrations.ts";
import { webpReader } from "~/lib/webp.ts";

export type DisplayImage = { etag: string; pixels: Buffer; png: Buffer };

const readWebp = webpReader(async () =>
	Buffer.from(wasmDataUrl.slice(wasmDataUrl.indexOf(",") + 1), "base64"),
);

function illustrationsDir(): string {
	const built = path.resolve(
		path.dirname(process.argv[1] ?? ""),
		"../public/illustrations",
	);
	return existsSync(built) ? built : path.resolve("public/illustrations");
}

async function loadPainting({ imageUrl }: CollagePainting) {
	const stem = paintingStem(imageUrl);
	if (!stem) throw new Error(`Not a painting: ${imageUrl}`);
	const file = await readFile(path.join(illustrationsDir(), `${stem}.webp`));
	// Decoding is synchronous; this lets waiting page requests in between birds.
	await new Promise((resolve) => setImmediate(resolve));
	return readWebp(file);
}

const pictures = new DisplayPictures<DisplayScreen, DisplayImage>(
	async (screen, drawn) => {
		const day = await readDisplayDay();
		const key = JSON.stringify(day);
		if (drawn?.key === key) return drawn;
		const [cardinal] = collageBirdsFrom([
			{ comName: "", sciName: "Cardinalis cardinalis", count: 1 },
		]);
		const picture =
			day.species.length === 0 && cardinal
				? await drawMessage(
						screen,
						cardinal.perched,
						NO_BIRDS_YET,
						[],
						loadPainting,
					)
				: await drawDay(screen, day, loadPainting);
		const pixels = packPixels(picture, screen.colors);
		const hash = createHash("sha256").update(pixels).digest("hex");
		const image = {
			etag: `"${hash.slice(0, 16)}"`,
			pixels,
			png: encodePng(picture, screen.colors),
		};
		return { key, image };
	},
);

/** Null when too many new screen sizes are asking at once; try again shortly. */
export function readDisplayImage(
	screen: DisplayScreen,
): Promise<DisplayImage> | null {
	const { width, height, colors } = screen;
	return pictures.read(`${width}x${height} ${colors}`, screen);
}
