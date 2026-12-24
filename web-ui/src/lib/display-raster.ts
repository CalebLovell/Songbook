import { crc32, deflateSync, inflateSync } from "node:zlib";

import type { GlyphBox, GlyphFont } from "~/lib/display-glyphs.ts";
import type { PaintedBounds } from "~/lib/painted-species.ts";

export const DISPLAY_COLORS = ["color", "gray", "ink"] as const;
/** Full color, the four grays better e-ink has, or only black and white. */
export type DisplayColors = (typeof DISPLAY_COLORS)[number];

export type Rgb = readonly [number, number, number];
export type Pixels = { width: number; height: number; data: Uint8ClampedArray };
export type Picture = { width: number; height: number; rgb: Uint8ClampedArray };

export const PAINTING_SIDE = 480;
const SOLID_ALPHA = 110;
/** Between one gray of a `gray` screen and the next. */
const GRAY_STEP = 85;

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
 * A painting in only black and white, or in four grays: sharpened, shaded with
 * dots, and outlined so a pale belly still has an edge on white.
 */
export function drawInked(
	picture: Picture,
	art: Pixels,
	left: number,
	top: number,
	kind: "gray" | "ink",
) {
	const step = kind === "ink" ? 255 : GRAY_STEP;
	const outline = kind === "ink" ? 0 : GRAY_STEP;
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
			const nearest = Math.round(grey[at] / step) * step;
			const shade = Math.min(255, Math.max(0, nearest));
			const error = grey[at] - shade;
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
			const tone = edge ? Math.min(shade, outline) : shade;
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
	// A name with a letter the glyphs lack still draws, with "?" in its place.
	const box = font.glyphs[char] ?? font.glyphs["?"];
	if (!box) throw new Error(`No display glyph for "${char}"`);
	return box;
}

/** `text`, cut short with an ellipsis where it would run past `room`. */
export function fitText(
	font: GlyphFont,
	size: number,
	text: string,
	room: number,
): string {
	if (textWidth(font, size, text) <= room) return text;
	const chars = [...text];
	while (chars.length > 0) {
		chars.pop();
		const cut = `${chars.join("").trimEnd()}\u2026`;
		if (textWidth(font, size, cut) <= room) return cut;
	}
	return "";
}

// 4 by 4 ordered dither, for tones on screens that only have black and white.
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

function toneAt([r, g, b]: Rgb): number {
	return (r * 0.299 + g * 0.587 + b * 0.114) / 255;
}

/**
 * A filled box, its corners rounded by `radius`. On black and white screens a
 * tone is dithered, so a light fill stays light.
 */
export function fillBox(
	picture: Picture,
	left: number,
	top: number,
	width: number,
	height: number,
	color: Rgb,
	ink: boolean,
	radius = 0,
) {
	const x0 = Math.round(left);
	const y0 = Math.round(top);
	const x1 = Math.round(left + width);
	const y1 = Math.round(top + height);
	const r = Math.min(radius, (x1 - x0) / 2, (y1 - y0) / 2);
	const tone = toneAt(color);
	for (let y = y0; y < y1; y++) {
		for (let x = x0; x < x1; x++) {
			const dx = Math.max(x0 + r - (x + 0.5), x + 0.5 - (x1 - r), 0);
			const dy = Math.max(y0 + r - (y + 0.5), y + 0.5 - (y1 - r), 0);
			const outside = r > 0 ? Math.hypot(dx, dy) - r : -1;
			if (outside >= 0.5) continue;
			const alpha = outside > -0.5 ? 0.5 - outside : 1;
			if (ink) {
				const dark = tone < (BAYER[(y & 3) * 4 + (x & 3)] + 0.5) / 16;
				if (alpha >= 0.5)
					blend(picture, x, y, dark ? [0, 0, 0] : [255, 255, 255], 255);
			} else blend(picture, x, y, color, Math.round(alpha * 255));
		}
	}
}

/** A straight stroke from one point to another, `width` wide with round ends. */
export function strokeLine(
	picture: Picture,
	from: [number, number],
	to: [number, number],
	width: number,
	color: Rgb,
	ink: boolean,
) {
	const [ax, ay] = from;
	const [bx, by] = to;
	const half = width / 2;
	const dx = bx - ax;
	const dy = by - ay;
	const length = dx * dx + dy * dy || 1;
	const tone = toneAt(color);
	for (
		let y = Math.floor(Math.min(ay, by) - half);
		y <= Math.max(ay, by) + half;
		y++
	) {
		for (
			let x = Math.floor(Math.min(ax, bx) - half);
			x <= Math.max(ax, bx) + half;
			x++
		) {
			const t = Math.max(
				0,
				Math.min(1, ((x + 0.5 - ax) * dx + (y + 0.5 - ay) * dy) / length),
			);
			const outside =
				Math.hypot(x + 0.5 - (ax + t * dx), y + 0.5 - (ay + t * dy)) - half;
			if (outside >= 0.5) continue;
			const alpha = outside > -0.5 ? 0.5 - outside : 1;
			if (ink) {
				const dark = tone < (BAYER[(y & 3) * 4 + (x & 3)] + 0.5) / 16;
				if (alpha >= 0.5)
					blend(picture, x, y, dark ? [0, 0, 0] : [255, 255, 255], 255);
			} else blend(picture, x, y, color, Math.round(alpha * 255));
		}
	}
}

/** A filled circle centred on `x`, `y`. */
export function fillDot(
	picture: Picture,
	x: number,
	y: number,
	radius: number,
	color: Rgb,
	ink: boolean,
) {
	fillBox(
		picture,
		x - radius,
		y - radius,
		radius * 2,
		radius * 2,
		color,
		ink,
		radius,
	);
}

function linear(c: number): number {
	const v = c / 255;
	return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function gamma(v: number): number {
	const c = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
	return Math.round(Math.min(1, Math.max(0, c)) * 255);
}

function oklab([r, g, b]: Rgb): [number, number, number] {
	const [lr, lg, lb] = [linear(r), linear(g), linear(b)];
	const l = Math.cbrt(
		0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb,
	);
	const m = Math.cbrt(
		0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb,
	);
	const s = Math.cbrt(
		0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb,
	);
	return [
		0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
		1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
		0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
	];
}

function fromOklab([L, a, b]: readonly number[]): Rgb {
	const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
	const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
	const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
	return [
		gamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
		gamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
		gamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
	];
}

/** CSS `color-mix(in oklab, a share%, b)`. */
export function mixColors(a: Rgb, share: number, b: Rgb): Rgb {
	const [pa, pb] = [oklab(a), oklab(b)];
	const t = share / 100;
	return fromOklab(pa.map((v, i) => v * t + pb[i] * (1 - t)));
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

/** Two bits a pixel, rows padded to whole bytes, first pixel in the high bits. */
export function packGrays(
	{ width, height, rgb }: Picture,
	three: "black" | "white",
): Buffer {
	const stride = Math.ceil(width / 4);
	const out = Buffer.alloc(stride * height);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const light = Math.round(rgb[(y * width + x) * 3] / GRAY_STEP);
			const level = three === "white" ? light : 3 - light;
			out[y * stride + (x >> 2)] |= level << (6 - 2 * (x & 3));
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

/** The picture back from `packRgb565`, or from the others with black set, for a PNG of a kept one. */
export function unpackPixels(
	pixels: Buffer,
	width: number,
	height: number,
	kind: DisplayColors,
): Picture {
	const rgb = new Uint8ClampedArray(width * height * 3);
	const stride = Math.ceil(width / 8);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const at = (y * width + x) * 3;
			if (kind === "ink") {
				const black = pixels[y * stride + (x >> 3)] & (0x80 >> (x & 7));
				rgb.fill(black ? 0 : 255, at, at + 3);
				continue;
			}
			if (kind === "gray") {
				const packed = pixels[y * Math.ceil(width / 4) + (x >> 2)];
				const level = (packed >> (6 - 2 * (x & 3))) & 3;
				rgb.fill(255 - level * GRAY_STEP, at, at + 3);
				continue;
			}
			const value = pixels.readUInt16LE((y * width + x) * 2);
			rgb[at] = Math.round(((value >> 11) * 255) / 31);
			rgb[at + 1] = Math.round((((value >> 5) & 63) * 255) / 63);
			rgb[at + 2] = Math.round(((value & 31) * 255) / 31);
		}
	}
	return { width, height, rgb };
}

export function encodePng(picture: Picture, kind: DisplayColors): Buffer {
	const { width, height, rgb } = picture;
	const body =
		kind === "ink"
			? packBits(picture, "white")
			: kind === "gray"
				? packGrays(picture, "white")
				: Buffer.from(rgb.buffer, rgb.byteOffset, rgb.byteLength);
	const stride = body.length / height;
	const rows = Buffer.alloc((stride + 1) * height);
	for (let y = 0; y < height; y++)
		body.copy(rows, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header[8] = { color: 8, gray: 2, ink: 1 }[kind];
	header[9] = kind === "color" ? 2 : 0;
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
