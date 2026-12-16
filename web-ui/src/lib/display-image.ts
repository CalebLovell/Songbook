import {
	type CollageBird,
	type CollagePainting,
	collageBirdsFrom,
} from "~/lib/collage-birds.ts";
import { type CollageMask, layoutCollage } from "~/lib/collage-layout.ts";
import type { DisplayDay } from "~/lib/display-day.ts";
import { DISPLAY_FONTS, type GlyphFont } from "~/lib/display-glyphs.ts";
import {
	blankPicture,
	type DisplayColors,
	drawInked,
	drawPainting,
	drawText,
	type Picture,
	type Pixels,
	packBits,
	packRgb565,
	type Rgb,
	scalePainting,
	textWidth,
} from "~/lib/display-raster.ts";
import { displayText } from "~/lib/display-text.ts";

export type DisplayScreen = {
	width: number;
	height: number;
	colors: DisplayColors;
};

export type LoadPainting = (painting: CollagePainting) => Promise<Pixels>;

// Every screen is laid out as if its long side were this, then scaled, so a
// small one isn't a crowded copy of a large one.
const LAYOUT_LONG_SIDE = 800;
// A bird drawn on fewer pixels than this is a smudge.
const PIXELS_PER_BIRD = 3000;
const MASK_LONG_SIDE = 72;
const ALPHA_FLOOR = 48;
const LINE_HEIGHT = 1.35;

type Palette = { ground: Rgb; text: Rgb; note: Rgb };
// --paper, --ink and --muted-foreground from styles.css.
const PALETTES: Record<DisplayColors, Palette> = {
	color: { ground: [251, 253, 246], text: [10, 29, 8], note: [102, 102, 102] },
	ink: { ground: [255, 255, 255], text: [0, 0, 0], note: [0, 0, 0] },
};

type Line = { font: GlyphFont; size: number; text: string; color: Rgb };

/** Sizes are drawn for an 800 by 480 screen; this is one of its pixels here. */
function unitOf({ width, height }: DisplayScreen): number {
	return Math.sqrt((width * height) / (800 * 480));
}

function fitLine(line: Line, room: number): Line {
	const width = textWidth(line.font, line.size, line.text);
	return width <= room ? line : { ...line, size: (line.size * room) / width };
}

function write(
	picture: Picture,
	{ font, size, text, color }: Line,
	left: number,
	top: number,
	colors: DisplayColors,
) {
	drawText(picture, font, size, text, left, top, color, colors === "ink");
}

function drawBird(
	picture: Picture,
	art: Pixels,
	left: number,
	top: number,
	colors: DisplayColors,
) {
	(colors === "ink" ? drawInked : drawPainting)(picture, art, left, top);
}

type Area = { x: number; y: number; width: number; height: number };

async function drawCollage(
	picture: Picture,
	birds: readonly CollageBird[],
	area: Area,
	colors: DisplayColors,
	load: LoadPainting,
) {
	const scale = LAYOUT_LONG_SIDE / Math.max(area.width, area.height);
	const byName = new Map(birds.map((bird) => [bird.comName, bird]));
	const tiles = [];
	for (const bird of birds) {
		const mask = maskOf(await load(bird.perched), bird.perched);
		tiles.push({ key: bird.comName, count: bird.count, mask });
	}
	const { placements } = layoutCollage(
		tiles,
		area.width * scale,
		area.height * scale,
	);
	for (const place of placements) {
		const bird = byName.get(place.key);
		if (!bird) continue;
		const art = scalePainting(
			await load(bird.perched),
			bird.perched.bounds,
			Math.max(1, Math.round(place.width / scale)),
			Math.max(1, Math.round(place.height / scale)),
		);
		const left = area.x + Math.floor(place.x / scale);
		drawBird(picture, art, left, area.y + Math.floor(place.y / scale), colors);
	}
}

function maskOf(source: Pixels, { bounds }: CollagePainting): CollageMask {
	const ratio = Math.min(1, MASK_LONG_SIDE / Math.max(bounds[2], bounds[3]));
	const width = Math.max(1, Math.round(bounds[2] * ratio));
	const height = Math.max(1, Math.round(bounds[3] * ratio));
	const small = scalePainting(source, bounds, width, height);
	const filled = new Uint8Array(width * height);
	for (let i = 0; i < filled.length; i++)
		filled[i] = small.data[i * 4 + 3] >= ALPHA_FLOOR ? 1 : 0;
	return { width, height, filled };
}

/** The day's birds, sized by how often each was heard, on a screen of any size. */
export async function drawDay(
	screen: DisplayScreen,
	day: DisplayDay,
	load: LoadPainting,
): Promise<Picture> {
	const { width, height, colors } = screen;
	const palette = PALETTES[colors];
	const picture = blankPicture(width, height, palette.ground);
	const unit = unitOf(screen);
	const margin = Math.round(18 * unit);
	const room = width - margin * 2;
	const words = displayText(day);
	const title = fitLine(
		{
			font: DISPLAY_FONTS.bold,
			size: Math.max(15, 34 * unit),
			text: words.title,
			color: palette.text,
		},
		room,
	);
	const note: Line = {
		font: DISPLAY_FONTS.regular,
		size: title.size * 0.76,
		text: words.note,
		color: palette.note,
	};
	write(picture, title, margin, margin, colors);
	const noteWidth = textWidth(note.font, note.size, note.text);
	// A narrow screen keeps only the species count.
	if (textWidth(title.font, title.size, title.text) + noteWidth < room * 0.94) {
		const top = margin + (title.size - note.size) * 0.92;
		write(picture, note, width - margin - noteWidth, top, colors);
	}
	const top = Math.round(margin + title.size * LINE_HEIGHT);
	const area = {
		x: margin,
		y: top,
		width: room,
		height: height - top - Math.round(margin * 0.7),
	};
	const birds = collageBirdsFrom(day.species)
		.sort((a, b) => b.count - a.count)
		.slice(0, Math.max(1, (area.width * area.height) / PIXELS_PER_BIRD));
	await drawCollage(picture, birds, area, colors, load);
	return picture;
}

/** One bird over a short message, in the middle of the screen. */
export async function drawMessage(
	screen: DisplayScreen,
	painting: CollagePainting,
	title: string,
	notes: readonly string[],
	load: LoadPainting,
): Promise<Picture> {
	const { width, height, colors } = screen;
	const palette = PALETTES[colors];
	const picture = blankPicture(width, height, palette.ground);
	const unit = unitOf(screen);
	const room = width * 0.92;
	const lines = [
		fitLine(
			{
				font: DISPLAY_FONTS.bold,
				size: Math.max(18, 48 * unit),
				text: title,
				color: palette.text,
			},
			room,
		),
		...notes.map((text) =>
			fitLine(
				{
					font: DISPLAY_FONTS.regular,
					size: Math.max(13, 26 * unit),
					text,
					color: palette.note,
				},
				room,
			),
		),
	];
	const textHeight = lines.reduce((sum, l) => sum + l.size * LINE_HEIGHT, 0);
	const [, , bw, bh] = painting.bounds;
	const gap = 12 * unit;
	const ratio = Math.min(
		room / bw,
		Math.min(height * 0.5, height * 0.9 - textHeight - gap) / bh,
	);
	const art = scalePainting(
		await load(painting),
		painting.bounds,
		Math.round(bw * ratio),
		Math.round(bh * ratio),
	);
	let top = Math.round((height - art.height - gap - textHeight) / 2);
	drawBird(picture, art, Math.round((width - art.width) / 2), top, colors);
	top += art.height + gap;
	for (const line of lines) {
		const left = (width - textWidth(line.font, line.size, line.text)) / 2;
		write(picture, line, left, top, colors);
		top += line.size * LINE_HEIGHT;
	}
	return picture;
}

/** What a bare board reads: no file format to decode, just the pixels. */
export function packPixels(picture: Picture, colors: DisplayColors): Buffer {
	return colors === "ink" ? packBits(picture, "black") : packRgb565(picture);
}
