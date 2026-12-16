import decodeWebp, { init } from "@jsquash/webp/decode.js";

import type { Pixels } from "~/lib/display-raster.ts";

let starting: Promise<void> | null = null;

/** Reads WebP files in plain Node, where there is no canvas, with no native code to install. */
export function webpReader(
	loadWasm: () => Promise<BufferSource>,
): (file: Uint8Array) => Promise<Pixels> {
	return async (file) => {
		starting ??= start(loadWasm).catch((error) => {
			starting = null;
			throw error;
		});
		await starting;
		const bytes = new Uint8Array(file).buffer;
		const { width, height, data } = await decodeWebp(bytes);
		return { width, height, data: data as Uint8ClampedArray };
	};
}

async function start(loadWasm: () => Promise<BufferSource>) {
	// The decoder hands its result back in the browser's ImageData.
	globalThis.ImageData ??= class {
		constructor(
			public data: Uint8ClampedArray,
			public width: number,
			public height: number,
		) {}
	} as unknown as typeof ImageData;
	await init(await WebAssembly.compile(await loadWasm()));
}
