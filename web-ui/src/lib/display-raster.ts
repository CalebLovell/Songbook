import { crc32, deflateSync, inflateSync } from "node:zlib";

import type { GlyphBox, GlyphFont } from "~/lib/display-glyphs.ts";
import type { PaintedBounds } from "~/lib/painted-species.ts";

export const DISPLAY_COLORS = ["color", "ink"] as const;
/** Full color, or only black and white as most e-ink has. */
export type DisplayColors = (typeof DISPLAY_COLORS)[number];

export type Rgb = readonly [number, number, number];
export type Pixels = { width: number; height: number; data: Uint8ClampedArray };
export type Picture = { width: number; height: number; rgb: Uint8ClampedArray };

const PAINTING_SIDE = 480;
const SOLID_ALPHA = 110;

export function blankPicture(
	width: number,
	height: number,
	color: Rgb,
): Picture {
	const rgb = new Uint8ClampedArray(width * height * 3);
	for (let i = 0; i < rgb.length; i++) rgb[i] = color[i % 3];
	return { width, height, rgb };
}

/** The painted part of a painting at a new size, each pixel the average of what it covers. */
export function scalePainting(
	source: Pixels,
	[bx, by, bw, bh]: PaintedBounds,
	width: number,
	height: number,
): Pixels {
	const unit = source.width / PAINTING_SIDE;
	const stepX = (bw * unit) / width;
	const stepY = (bh * unit) / height;
	const data = new Uint8ClampedArray(width * height * 4);
	for (let y = 0; y < height; y++) {
		const top = Math.floor(by * unit + y * stepY);
		const bottom = Math.min(
			source.height,
			Math.max(top + 1, Math.round(by * unit + (y + 1) * stepY)),
		);
		for (let x = 0; x < width; x++) {
			const left = Math.floor(bx * unit + x * stepX);
			const right = Math.min(
				source.width,
				Math.max(left + 1, Math.round(bx * unit + (x + 1) * stepX)),
			);
			let red = 0;
			let green = 0;
			let blue = 0;
			let alpha = 0;
			let count = 0;
			for (let sy = top; sy < bottom; sy++) {
				for (let sx = left; sx < right; sx++) {
					const at = (sy * source.width + sx) * 4;
					const a = source.data[at + 3];
					red += source.data[at] * a;
					green += source.data[at + 1] * a;
					blue += source.data[at + 2] * a;
					alpha += a;
					count++;
				}
			}
			if (alpha === 0) continue;
			const to = (y * width + x) * 4;
			data[to] = red / alpha;
			data[to + 1] = green / alpha;
			data[to + 2] = blue / alpha;
			data[to + 3] = alpha / count;
		}
	}
	return { width, height, data };
}

function blend(
	picture: Picture,
	x: number,
	y: number,
	[r, g, b]: Rgb,
	alpha: number,
) {
	if (x < 0 || y < 0 || x >= picture.width || y >= picture.height) return;
	const at = (y * picture.width + x) * 3;
	const share = alpha / 255;
	picture.rgb[at] += (r - picture.rgb[at]) * share;
	picture.rgb[at + 1] += (g - picture.rgb[at + 1]) * share;
	picture.rgb[at + 2] += (b - picture.rgb[at + 2]) * share;
}

export function drawPainting(
	picture: Picture,
	art: Pixels,
	left: number,
	top: number,
) {
	for (let y = 0; y < art.height; y++) {
		for (let x = 0; x < art.width; x++) {
			const at = (y * art.width + x) * 4;
			const color: Rgb = [art.data[at], art.data[at + 1], art.data[at + 2]];
			blend(picture, left + x, top + y, color, art.data[at + 3]);
		}
	}
}

/**
 * A painting as pure black and white: sharpened, shaded with dots, and outlined
 * so a pale belly still has an edge on white.
 */
export function drawInked(
	picture: Picture,
	art: Pixels,
	left: number,
	top: number,
) {
	const { width, height } = art;
	const solid = (x: number, y: number) =>
		x >= 0 &&
		y >= 0 &&
		x < width &&
		y < height &&
		art.data[(y * width + x) * 4 + 3] > SOLID_ALPHA;
	const grey = inkTones(art);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const at = y * width + x;
			const white = grey[at] >= 128;
			const error = grey[at] - (white ? 255 : 0);
			if (x + 1 < width) grey[at + 1] += (error * 7) / 16;
			if (y + 1 < height) {
				if (x > 0) grey[at + width - 1] += (error * 3) / 16;
				grey[at + width] += (error * 5) / 16;
				if (x + 1 < width) grey[at + width + 1] += error / 16;
			}
			if (!solid(x, y)) continue;
			const edge =
				!solid(x - 1, y) ||
				!solid(x + 1, y) ||
				!solid(x, y - 1) ||
				!solid(x, y + 1);
			const tone = white && !edge ? 255 : 0;
			blend(picture, left + x, top + y, [tone, tone, tone], 255);
		}
	}
}

function inkTones({ width, height, data }: Pixels): Float32Array {
	const grey = new Float32Array(width * height);
	const histogram = new Uint32Array(256);
	for (let i = 0; i < grey.length; i++) {
		const alpha = data[i * 4 + 3] / 255;
		const tone =
			data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114;
		grey[i] = tone * alpha + 255 * (1 - alpha);
		histogram[Math.round(grey[i])]++;
	}
	const cut = grey.length / 100;
	let dark = 0;
	for (let seen = histogram[0]; seen <= cut && dark < 254; )
		seen += histogram[++dark];
	let light = 255;
	for (let seen = histogram[255]; seen <= cut && light > dark + 1; )
		seen += histogram[--light];
	const clamp = (v: number) => Math.min(255, Math.max(0, v));
	const stretched = grey.map((v) => clamp(((v - dark) * 255) / (light - dark)));
	const sharp = new Float32Array(grey.length);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			let sum = 0;
			for (let dy = -1; dy <= 1; dy++) {
				for (let dx = -1; dx <= 1; dx++) {
					const sx = Math.min(width - 1, Math.max(0, x + dx));
					const sy = Math.min(height - 1, Math.max(0, y + dy));
					const weight = (dx === 0 ? 2 : 1) * (dy === 0 ? 2 : 1);
					sum += stretched[sy * width + sx] * weight;
				}
			}
			const at = y * width + x;
			const v = clamp(stretched[at] + (stretched[at] - sum / 16) * 1.6);
			sharp[at] = 255 * (v / 255) ** 0.8;
		}
	}
	return sharp;
}

const inflated = new Map<GlyphFont, Buffer>();

function opacityOf(font: GlyphFont): Buffer {
	let opacity = inflated.get(font);
	if (!opacity) {
		opacity = inflateSync(Buffer.from(font.opacity, "base64"));
		inflated.set(font, opacity);
	}
	return opacity;
}

function boxOf(font: GlyphFont, char: string): GlyphBox {
	const box = font.glyphs[char];
	if (!box) throw new Error(`No display glyph for "${char}"`);
	return box;
}

export function textWidth(font: GlyphFont, size: number, text: string): number {
	const advance = [...text].reduce((sum, c) => sum + boxOf(font, c)[0], 0);
	return (advance * size) / font.size;
}

/** `sharp` leaves no grey edges, for screens that only have black and white. */
export function drawText(
	picture: Picture,
	font: GlyphFont,
	size: number,
	text: string,
	left: number,
	top: number,
	color: Rgb,
	sharp: boolean,
) {
	const opacity = opacityOf(font);
	const scale = size / font.size;
	let pen = left;
	for (const char of text) {
		const [advance, gx, gy, width, height, start] = boxOf(font, char);
		// Whole-pixel letters keep stems even where nothing can be blended.
		const originX = sharp ? Math.round(pen) : pen;
		const x0 = Math.floor(originX + gx * scale);
		const x1 = Math.ceil(originX + (gx + width) * scale);
		const y0 = Math.floor(top + gy * scale);
		const y1 = Math.ceil(top + (gy + height) * scale);
		for (let y = y0; y < y1; y++) {
			for (let x = x0; x < x1; x++) {
				const alpha = coverage(
					opacity,
					start,
					width,
					height,
					(x - originX) / scale - gx,
					(y - top) / scale - gy,
					1 / scale,
				);
				if (sharp ? alpha >= 112 : alpha > 0)
					blend(picture, x, y, color, sharp ? 255 : alpha);
			}
		}
		pen += advance * scale;
	}
}

/** How much of one pixel of the screen a letter covers, 0 to 255. */
function coverage(
	opacity: Buffer,
	start: number,
	width: number,
	height: number,
	left: number,
	top: number,
	side: number,
): number {
	let sum = 0;
	const right = left + side;
	const bottom = top + side;
	const fromX = Math.max(0, Math.floor(left));
	const toX = Math.min(width, Math.ceil(right));
	for (
		let y = Math.max(0, Math.floor(top));
		y < Math.min(height, Math.ceil(bottom));
		y++
	) {
		const tall = Math.min(y + 1, bottom) - Math.max(y, top);
		for (let x = fromX; x < toX; x++) {
			const wide = Math.min(x + 1, right) - Math.max(x, left);
			sum += opacity[start + y * width + x] * tall * wide;
		}
	}
	return sum / (side * side);
}

/** One bit a pixel, rows padded to whole bytes, first pixel in the high bit. */
export function packBits(
	{ width, height, rgb }: Picture,
	set: "black" | "white",
): Buffer {
	const stride = Math.ceil(width / 8);
	const out = Buffer.alloc(stride * height);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const black = rgb[(y * width + x) * 3] < 128;
			if (black === (set === "black"))
				out[y * stride + (x >> 3)] |= 0x80 >> (x & 7);
		}
	}
	return out;
}

/** Two bytes a pixel, low byte first: five bits red, six green, five blue. */
export function packRgb565({ width, height, rgb }: Picture): Buffer {
	const out = Buffer.alloc(width * height * 2);
	for (let i = 0; i < width * height; i++) {
		const r = Math.round((rgb[i * 3] * 31) / 255);
		const g = Math.round((rgb[i * 3 + 1] * 63) / 255);
		const b = Math.round((rgb[i * 3 + 2] * 31) / 255);
		out.writeUInt16LE((r << 11) | (g << 5) | b, i * 2);
	}
	return out;
}

export function encodePng(picture: Picture, kind: DisplayColors): Buffer {
	const { width, height, rgb } = picture;
	const body =
		kind === "ink"
			? packBits(picture, "white")
			: Buffer.from(rgb.buffer, rgb.byteOffset, rgb.byteLength);
	const stride = body.length / height;
	const rows = Buffer.alloc((stride + 1) * height);
	for (let y = 0; y < height; y++)
		body.copy(rows, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header[8] = kind === "ink" ? 1 : 8;
	header[9] = kind === "ink" ? 0 : 2;
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		pngChunk("IHDR", header),
		pngChunk("IDAT", deflateSync(rows)),
		pngChunk("IEND", Buffer.alloc(0)),
	]);
}

function pngChunk(type: string, data: Buffer): Buffer {
	const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
	const out = Buffer.alloc(body.length + 8);
	out.writeUInt32BE(data.length, 0);
	body.copy(out, 4);
	out.writeUInt32BE(crc32(body), body.length + 4);
	return out;
}
