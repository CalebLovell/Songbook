import "@tanstack/react-start/server-only";

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import wasmDataUrl from "@jsquash/webp/codec/dec/webp_dec.wasm?inline";

import type { CollagePainting } from "~/lib/collage-birds.ts";
import { readDisplayDay } from "~/lib/display-day.server.ts";
import {
	type DisplayScreen,
	drawMessage,
	drawPlace,
	packPixels,
} from "~/lib/display-image.ts";
import { DisplayPictures } from "~/lib/display-pictures.ts";
import { encodePng, unpackPixels } from "~/lib/display-raster.ts";
import {
	type DisplayPlace,
	type DrawnPlace,
	HOME,
	placeName,
} from "~/lib/display-screens.ts";
import {
	EMPTY_NEST,
	NO_BIRDS_YET,
	NO_BIRDS_YET_NOTE,
} from "~/lib/display-text.ts";
import { paintingStem } from "~/lib/illustrations.ts";
import { webpReader } from "~/lib/webp.ts";

export type DisplayImage = DrawnPlace & {
	place: DisplayPlace;
	etag: string;
	/**
	 * The board's pixels, deflated: a tenth the size for most screens, a third for the
	 * collage. Only this is kept, since a station keeps a dozen pictures and has
	 * little memory to spare; the others are made from it when asked for.
	 */
	deflated: Buffer;
	pixels: () => Buffer;
	png: () => Buffer;
};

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

type Asked = DisplayScreen & { place: DisplayPlace };

const pictures = new DisplayPictures<Asked, DisplayImage>(
	async (asked, drawn) => {
		const day = await readDisplayDay();
		const key = JSON.stringify(day);
		if (drawn?.key === key) return drawn;
		const { place, ...screen } = asked;
		const shown =
			day.species.length === 0
				? {
						picture: await drawMessage(
							screen,
							EMPTY_NEST,
							NO_BIRDS_YET,
							[NO_BIRDS_YET_NOTE],
							loadPainting,
						),
						place: HOME,
						pages: 1,
						placeAt: () => null,
						alone: true,
					}
				: await drawPlace(screen, place, day, loadPainting);
		const packed = packPixels(shown.picture, screen.colors);
		const hash = createHash("sha256").update(packed).digest("hex");
		const deflated = deflateRawSync(packed);
		const pixels = () => inflateRawSync(deflated);
		const image: DisplayImage = {
			place: shown.place,
			pages: shown.pages,
			placeAt: shown.placeAt,
			alone: shown.alone,
			etag: `"${hash.slice(0, 16)}"`,
			deflated,
			pixels,
			png: () =>
				encodePng(
					unpackPixels(pixels(), screen.width, screen.height, screen.colors),
					screen.colors,
				),
		};
		return { key, image };
	},
);

/** Null when too many new screen sizes are asking at once; try again shortly. */
export function readDisplayImage(
	screen: DisplayScreen,
	place: DisplayPlace = HOME,
): Promise<DisplayImage> | null {
	const { width, height, colors } = screen;
	const size = `${width}x${height} ${colors}`;
	return pictures.read(
		`${size} ${placeName(place)}`,
		{ ...screen, place },
		size,
	);
}
