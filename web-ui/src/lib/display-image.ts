import { inflateSync } from "node:zlib";

import {
	type CollageBird,
	type CollagePainting,
	collageBirdsFrom,
	daySeed,
	flyingNames,
} from "~/lib/collage-birds.ts";
import {
	type CollageMask,
	layoutCollage,
	ownerAt,
} from "~/lib/collage-layout.ts";
import type {
	DisplayBird,
	DisplayDay,
	DisplayDayDetail,
	DisplaySun,
} from "~/lib/display-day.ts";
import { DISPLAY_FONTS, type GlyphFont } from "~/lib/display-glyphs.ts";
import {
	blankPicture,
	type DisplayColors,
	drawInked,
	drawPainting,
	drawText,
	fillBox,
	fillDot,
	fitText,
	mixColors,
	PAINTING_SIDE,
	type Picture,
	type Pixels,
	packBits,
	packGrays,
	packRgb565,
	type Rgb,
	scalePainting,
	strokeLine,
	textWidth,
} from "~/lib/display-raster.ts";
import {
	DISPLAY_VIEWS,
	type DisplayPlace,
	type DrawnPlace,
	HOME,
} from "~/lib/display-screens.ts";
import { displayText, VIEW_TITLES } from "~/lib/display-text.ts";
import { DISPLAY_WORDMARK } from "~/lib/display-wordmark.ts";
import { heatMaximum, heatMix, heatMossAt } from "~/lib/heatmap.ts";
import { compactCount } from "~/lib/number-format.ts";
import { comNameToSlug } from "~/lib/species-slug.ts";

export type DisplayScreen = {
	width: number;
	height: number;
	colors: DisplayColors;
};

export type LoadPainting = (painting: CollagePainting) => Promise<Pixels>;

/** A drawn screen, and where a tap on it leads. */
export type DrawnScreen = DrawnPlace & { picture: Picture };

// Every screen is laid out as if its long side were this, then scaled, so a
// small one isn't a crowded copy of a large one.
const LAYOUT_LONG_SIDE = 800;
// A bird drawn on fewer pixels than this is a smudge.
const PIXELS_PER_BIRD = 3000;
const MASK_LONG_SIDE = 72;
const ALPHA_FLOOR = 48;
const LINE_HEIGHT = 1.35;
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const TICK_HOURS = new Set([0, 3, 6, 9, 12, 15, 18, 21]);

type Palette = {
	ground: Rgb;
	text: Rgb;
	note: Rgb;
	moss: Rgb;
	bark: Rgb;
	meadow: Rgb | null;
	track: Rgb;
	empty: Rgb;
	heat: (moss: number) => Rgb;
	paperDigit: Rgb;
	sunrise: Rgb;
	sunset: Rgb;
	/** The stretch of the hour line between sunrise and sunset. */
	daylight: Rgb;
};
// The light theme's tokens from styles.css.
const PAPER: Rgb = [251, 253, 246];
const PAPER_RAISED: Rgb = [255, 255, 255];
const MOSS: Rgb = [32, 59, 20];
const SAND: Rgb = [198, 154, 88];
const CLAY: Rgb = [156, 74, 52];
const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [255, 255, 255];
// The two grays between them on a `gray` screen. Flat fills use only these, so
// none turns to dots.
const LIGHT_GRAY: Rgb = [170, 170, 170];
const DARK_GRAY: Rgb = [85, 85, 85];
const PALETTES: Record<DisplayColors, Palette> = {
	color: {
		ground: PAPER,
		text: [10, 29, 8],
		note: [102, 102, 102],
		moss: MOSS,
		bark: [71, 47, 29],
		meadow: [248, 250, 242],
		track: mixColors(MOSS, 28, PAPER),
		empty: mixColors(MOSS, 4, PAPER_RAISED),
		heat: (moss) => mixColors(MOSS, moss, PAPER_RAISED),
		paperDigit: PAPER,
		sunrise: mixColors(CLAY, 60, SAND),
		sunset: [95, 95, 158],
		daylight: mixColors(SAND, 55, PAPER),
	},
	gray: {
		ground: WHITE,
		text: BLACK,
		note: BLACK,
		moss: BLACK,
		bark: BLACK,
		meadow: null,
		track: LIGHT_GRAY,
		empty: WHITE,
		// White digits start at 66, on the dark gray.
		heat: (moss) => (moss >= 85 ? BLACK : moss >= 66 ? DARK_GRAY : LIGHT_GRAY),
		paperDigit: WHITE,
		sunrise: BLACK,
		sunset: BLACK,
		daylight: DARK_GRAY,
	},
	ink: {
		ground: [255, 255, 255],
		text: [0, 0, 0],
		note: [0, 0, 0],
		moss: [0, 0, 0],
		bark: [0, 0, 0],
		meadow: null,
		track: [170, 170, 170],
		empty: [255, 255, 255],
		heat: (moss) => mixColors([0, 0, 0], moss, [255, 255, 255]),
		paperDigit: [255, 255, 255],
		sunrise: [0, 0, 0],
		sunset: [0, 0, 0],
		daylight: [120, 120, 120],
	},
};

type Line = { font: GlyphFont; size: number; text: string; color: Rgb };
type Area = { x: number; y: number; width: number; height: number };
type Hit = Area & { place: DisplayPlace };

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

/** Text whose letters sit centred on `middle`. */
function writeCentred(
	picture: Picture,
	line: Line,
	left: number,
	middle: number,
	colors: DisplayColors,
) {
	write(picture, line, left, middle - line.size * 0.62, colors);
}

function widthOf(line: Line): number {
	return textWidth(line.font, line.size, line.text);
}

function drawBird(
	picture: Picture,
	art: Pixels,
	left: number,
	top: number,
	colors: DisplayColors,
) {
	if (colors === "color") drawPainting(picture, art, left, top);
	else drawInked(picture, art, left, top, colors);
}

/** A painting as large as fits in `box`, centred there. */
async function drawFitted(
	picture: Picture,
	painting: CollagePainting,
	box: Area,
	colors: DisplayColors,
	load: LoadPainting,
) {
	const [, , bw, bh] = painting.bounds;
	const ratio = Math.min(box.width / bw, box.height / bh);
	const width = Math.max(1, Math.round(bw * ratio));
	const height = Math.max(1, Math.round(bh * ratio));
	const art = scalePainting(
		await load(painting),
		painting.bounds,
		width,
		height,
	);
	drawBird(
		picture,
		art,
		Math.round(box.x + (box.width - width) / 2),
		Math.round(box.y + (box.height - height) / 2),
		colors,
	);
}

function contains(area: Area, x: number, y: number): boolean {
	return (
		x >= area.x &&
		y >= area.y &&
		x < area.x + area.width &&
		y < area.y + area.height
	);
}

/** Lays out and draws the flock; returns the bird under a point. */
async function drawCollage(
	picture: Picture,
	birds: readonly (CollageBird & { painting: CollagePainting })[],
	area: Area,
	colors: DisplayColors,
	load: LoadPainting,
): Promise<(x: number, y: number) => string | null> {
	const scale = LAYOUT_LONG_SIDE / Math.max(area.width, area.height);
	const byName = new Map(birds.map((bird) => [bird.comName, bird]));
	const tiles: { key: string; count: number; mask: CollageMask }[] = [];
	for (const bird of birds) {
		const mask = await maskFor(bird.painting, load);
		tiles.push({ key: bird.comName, count: bird.count, mask });
	}
	const layout = layoutCollage(tiles, area.width * scale, area.height * scale);
	for (const place of layout.placements) {
		const bird = byName.get(place.key);
		if (!bird) continue;
		const width = Math.max(1, Math.round(place.width / scale));
		const height = Math.max(1, Math.round(place.height / scale));
		const [, , bw, bh] = bird.painting.bounds;
		// How large the whole painting has to be for its bird to come out this size.
		const side = Math.ceil(Math.max((width * 480) / bw, (height * 480) / bh));
		const art = scalePainting(
			await spriteFor(bird.painting, side, load),
			bird.painting.bounds,
			width,
			height,
		);
		const left = area.x + Math.floor(place.x / scale);
		drawBird(picture, art, left, area.y + Math.floor(place.y / scale), colors);
	}
	return (x, y) => {
		if (!contains(area, x, y)) return null;
		const owner = ownerAt(layout, (x - area.x) * scale, (y - area.y) * scale);
		return tiles[owner]?.key ?? null;
	};
}

// The collage redraws whenever a bird is heard, and decoding its forty
// paintings each time takes a burst of memory a small Pi can't spare. Each is
// kept instead near the size it's drawn, a fraction of the full painting, so a
// redraw decodes only a bird that's new or has grown.
const SPRITE_STEP = 32;
const SPRITES_KEPT = 120;
const sprites = new Map<string, Pixels>();

async function spriteFor(
	painting: CollagePainting,
	side: number,
	load: LoadPainting,
): Promise<Pixels> {
	const kept = sprites.get(painting.imageUrl);
	if (kept && kept.width >= Math.min(2 * side, PAINTING_SIDE)) return kept;
	const full = await load(painting);
	// Twice the size drawn, so scaling it down again stays as sharp as from the painting.
	const step = Math.ceil((2 * side) / SPRITE_STEP) * SPRITE_STEP;
	const ratio = step / full.width;
	const sprite =
		step >= full.width
			? full
			: scalePainting(
					full,
					[0, 0, PAINTING_SIDE, (full.height / full.width) * PAINTING_SIDE],
					step,
					Math.round(full.height * ratio),
				);
	if (sprites.size >= SPRITES_KEPT) sprites.clear();
	sprites.set(painting.imageUrl, sprite);
	return sprite;
}

// A few KB each, and the same every redraw: kept, so each redraw of the collage
// decodes a painting once, to draw it, rather than twice.
const MASKS_KEPT = 400;
const masks = new Map<string, CollageMask>();

async function maskFor(
	painting: CollagePainting,
	load: LoadPainting,
): Promise<CollageMask> {
	const kept = masks.get(painting.imageUrl);
	if (kept) return kept;
	const mask = maskOf(await load(painting), painting);
	if (masks.size >= MASKS_KEPT) masks.clear();
	masks.set(painting.imageUrl, mask);
	return mask;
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

let wordmark: Pixels | null = null;

function wordmarkPixels(): Pixels {
	wordmark ??= {
		width: DISPLAY_WORDMARK.width,
		height: DISPLAY_WORDMARK.height,
		data: new Uint8ClampedArray(
			inflateSync(Buffer.from(DISPLAY_WORDMARK.rgba, "base64")),
		),
	};
	return wordmark;
}

/**
 * As in the browser: the wordmark (or Back, on a bird) on the left, a dot for
 * each view in the middle, and the day's counts on the right.
 */
function drawHeader(
	picture: Picture,
	day: DisplayDay,
	place: DisplayPlace,
	screen: DisplayScreen,
	palette: Palette,
	box: Area,
): Hit[] {
	const hits: Hit[] = [];
	const unit = unitOf(screen);
	const size = Math.max(11, 15 * unit);
	const middle = box.y + box.height / 2;
	const ink = screen.colors === "ink";
	const text = displayText(day);
	const bold = (words: string): Line => ({
		font: DISPLAY_FONTS.bold,
		size,
		text: words,
		color: palette.text,
	});
	const plain = (words: string): Line => ({
		font: DISPLAY_FONTS.regular,
		size,
		text: words,
		color: palette.note,
	});
	const total = (lines: Line[]) =>
		lines.reduce((sum, line) => sum + widthOf(line), 0);

	let leftWidth: number;
	if (place.bird) {
		// The site's Back button: lucide's chevron-left in a box 8/7 of the type,
		// a gap of 4/7 before the word; the chevron's point sits on the margin.
		const back = {
			font: DISPLAY_FONTS.regular,
			size: size * 1.1,
			text: "Back",
			color: palette.moss,
		};
		const icon = (back.size * 8) / 7;
		const point = (x: number, y: number): [number, number] => [
			box.x + ((x - 9) / 24) * icon,
			middle + ((y - 12) / 24) * icon,
		];
		const stroke = (2 / 24) * icon;
		strokeLine(picture, point(15, 6), point(9, 12), stroke, palette.moss, ink);
		strokeLine(picture, point(9, 12), point(15, 18), stroke, palette.moss, ink);
		const wordLeft = box.x + (15 / 24) * icon + (back.size * 4) / 7;
		writeCentred(picture, back, wordLeft, middle, screen.colors);
		leftWidth = wordLeft + widthOf(back) - box.x;
		hits.push({
			x: 0,
			y: 0,
			width: box.x + leftWidth + 24 * unit,
			height: box.y + box.height,
			place: { ...place, bird: null },
		});
	} else {
		const source = wordmarkPixels();
		const markHeight = Math.round(23 * unit);
		leftWidth = Math.round((markHeight * source.width) / source.height);
		const mark = scalePainting(
			source,
			[0, 0, 480, (480 * source.height) / source.width],
			leftWidth,
			markHeight,
		);
		drawBird(
			picture,
			mark,
			box.x,
			Math.round(middle - markHeight * 0.62),
			screen.colors,
		);
		hits.push({
			x: 0,
			y: 0,
			width: box.x + leftWidth + 12 * unit,
			height: box.y + box.height,
			place: { view: "birds", page: 0, bird: null },
		});
	}
	// The collage carries the day's counts; List and Activity draw their titles
	// once they know their pages; a bird's page has nothing.
	let right: Line[] = [];
	if (!place.bird && place.view === "birds" && day.species.length > 0) {
		right = [
			bold(text.detections),
			plain(` ${text.detectionsWord}  ·  `),
			bold(text.species),
			plain(` ${text.speciesWord}`),
		];
		// The counts give way when the screen is narrow: first the day, then
		// the detections.
		const room = box.width - leftWidth - 24 * unit;
		if (text.day && total(right) + total([plain(`${text.day}  ·  `)]) <= room)
			right.unshift(plain(`${text.day}  ·  `));
		if (total(right) > room) right.splice(0, right.length - 2);
	}
	let left = box.x + box.width - total(right);
	for (const line of right) {
		writeCentred(picture, line, left, middle, screen.colors);
		left += widthOf(line);
	}
	return hits;
}

/** The bird's perched painting, or for its own page, its flying one where painted. */
function paintingFor(
	bird: { sciName: string },
	pose: "perched" | "flight" = "perched",
): CollagePainting | null {
	const paintings = collageBirdsFrom([
		{ comName: "", sciName: bird.sciName, count: 1 },
	])[0];
	if (!paintings) return null;
	return (pose === "flight" ? paintings.flight : null) ?? paintings.perched;
}

/** "7:53 PM" from a detection's HH:MM:SS. */
function clock(time: string): string {
	const [hours, minutes] = time.split(":").map(Number);
	const hour = hours % 12 || 12;
	return `${hour}:${String(minutes).padStart(2, "0")} ${hours < 12 ? "AM" : "PM"}`;
}

function hourTick(hour: number): string {
	if (hour === 0) return "12 AM";
	if (hour < 12) return `${hour} AM`;
	if (hour === 12) return "12 PM";
	return `${hour - 12} PM`;
}

type Frame = {
	picture: Picture;
	palette: Palette;
	unit: number;
	/** One em of the browser display at this size. */
	em: number;
	area: Area;
	hits: Hit[];
	colors: DisplayColors;
};

function frameFor(
	screen: DisplayScreen,
	day: DisplayDay,
	place: DisplayPlace,
): Frame {
	const { width, height, colors } = screen;
	const palette = PALETTES[colors];
	const picture = blankPicture(width, height, palette.ground);
	const unit = unitOf(screen);
	const margin = Math.round(16 * unit);
	const room = width - margin * 2;
	const headerHeight = Math.round(36 * unit);
	const hits = drawHeader(picture, day, place, screen, palette, {
		x: margin,
		y: Math.round(margin / 2),
		width: room,
		height: headerHeight,
	});
	const top = Math.round(margin / 2 + headerHeight);
	// The views' dots sit centred in a band along the bottom; a bird page has
	// none, and keeps the same margin below as at the sides.
	// The footer matches the header, dots or not, so every view's content has
	// the same room and sits centred in it.
	const footer = top;
	if (!place.bird)
		hits.push(
			...drawDots(picture, place, screen, palette, height - FOOTER_DOTS * unit),
		);
	return {
		picture,
		palette,
		unit,
		em: 16.8 * unit,
		colors,
		area: {
			x: margin,
			y: top,
			width: room,
			// A view sits its rows on the bottom and leaves what's spare between
			// them and the header.
			height: height - top - footer,
		},
		hits,
	};
}

/**
 * List's or Activity's title, on the right of the header. Screens without color
 * are stepped through with buttons, so they also say which page this is.
 */
function drawTitle(
	{ picture, palette, unit, area, colors }: Frame,
	view: keyof typeof VIEW_TITLES,
	page: number,
	pages: number,
) {
	const numbered = colors !== "color" && pages > 1;
	const line: Line = {
		font: DISPLAY_FONTS.regular,
		size: Math.max(11, 15 * unit),
		text: `${VIEW_TITLES[view]}${numbered ? `  ·  ${page + 1} of ${pages}` : ""}`,
		color: palette.note,
	};
	const margin = area.x;
	writeCentred(
		picture,
		line,
		area.x + area.width - widthOf(line),
		Math.round(margin / 2) + (area.y - Math.round(margin / 2)) / 2,
		colors,
	);
}

/** How far the dots sit above the bottom edge, in 800 by 480 pixels. */
const FOOTER_DOTS = 22;

/** The three views as dots, the one shown filled; each dot opens its view. */
function drawDots(
	picture: Picture,
	place: DisplayPlace,
	screen: DisplayScreen,
	palette: Palette,
	middle: number,
): Hit[] {
	const unit = unitOf(screen);
	const pitch = 27 * unit;
	const first = screen.width / 2 - pitch;
	return DISPLAY_VIEWS.map((view, index) => {
		const x = first + index * pitch;
		fillDot(
			picture,
			x,
			middle,
			4.2 * unit,
			view === place.view ? palette.moss : palette.track,
			screen.colors === "ink",
		);
		return {
			x: x - pitch / 2,
			// The band, no higher: a row above may be tapped near its foot.
			y: 2 * middle - screen.height,
			width: pitch,
			height: 2 * (screen.height - middle),
			place: { view, page: 0, bird: null },
		};
	});
}

function hitsAt(hits: Hit[]) {
	return (x: number, y: number) =>
		hits.find((hit) => contains(hit, x, y))?.place ?? null;
}

async function drawBirds(
	screen: DisplayScreen,
	day: DisplayDay,
	load: LoadPainting,
): Promise<DrawnScreen> {
	const frame = frameFor(screen, day, HOME);
	const { area } = frame;
	// A share of the birds fly, as on the site, the same ones all day.
	const flying = flyingNames(
		collageBirdsFrom(day.species),
		daySeed(day.date ?? ""),
	);
	const birds = collageBirdsFrom(day.species)
		.sort((a, b) => b.count - a.count)
		.slice(0, Math.max(1, (area.width * area.height) / PIXELS_PER_BIRD))
		.map((bird) => ({
			...bird,
			painting:
				bird.flight && flying.has(bird.comName) ? bird.flight : bird.perched,
		}));
	const birdAt = await drawCollage(
		frame.picture,
		birds,
		area,
		screen.colors,
		load,
	);
	const headerAt = hitsAt(frame.hits);
	return {
		picture: frame.picture,
		place: HOME,
		pages: 1,
		placeAt: (x, y) => {
			const name = birdAt(x, y);
			if (name) return { ...HOME, bird: comNameToSlug(name) };
			return headerAt(x, y);
		},
	};
}

/** Every bird of the day, busiest first, two columns where they fit. */
async function drawList(
	screen: DisplayScreen,
	day: DisplayDayDetail,
	place: DisplayPlace,
	load: LoadPainting,
): Promise<DrawnScreen> {
	const frame = frameFor(screen, day, place);
	const { picture, palette, em, area, unit } = frame;
	const ink = screen.colors === "ink";
	const columns = area.width / unit >= 600 ? 2 : 1;
	const gap = em;
	const columnWidth = (area.width - gap * (columns - 1)) / columns;
	const rowHeight = 3.2 * em;
	// Rows hang just under the header, leaving the spare room above the dots.
	const rows = Math.max(
		1,
		Math.floor((area.height - 2 * BREATHING * unit) / rowHeight),
	);
	// Centred on a full page, so a short last page keeps the same rows in place.
	const listTop = area.y + (area.height - rows * rowHeight) / 2;
	const perPage = rows * columns;
	const pages = Math.max(1, Math.ceil(day.species.length / perPage));
	const page = Math.min(place.page, pages - 1);
	drawTitle(frame, "list", page, pages);
	const shown = day.species.slice(page * perPage, (page + 1) * perPage);
	const hits = [...frame.hits];
	for (const [index, bird] of shown.entries()) {
		const row = Math.floor(index / columns);
		const x = area.x + (index % columns) * (columnWidth + gap);
		const y = listTop + row * rowHeight;
		const middle = y + rowHeight / 2;
		if (palette.meadow && row % 2 === 0)
			fillBox(
				picture,
				x,
				y,
				columnWidth,
				rowHeight,
				palette.meadow,
				ink,
				4 * unit,
			);
		const pad = 0.6 * em;
		const thumb = 2.4 * em;
		const painting = paintingFor(bird);
		if (painting)
			await drawFitted(
				picture,
				painting,
				{ x: x + pad, y: middle - thumb / 2, width: thumb, height: thumb },
				screen.colors,
				load,
			);
		const count: Line = {
			font: DISPLAY_FONTS.bold,
			size: em,
			text: bird.count.toLocaleString("en-US"),
			color: palette.text,
		};
		const countLeft = x + columnWidth - pad - widthOf(count);
		writeCentred(picture, count, countLeft, middle, screen.colors);
		const textLeft = x + pad + thumb + 0.7 * em;
		const textRoom = countLeft - textLeft - 0.7 * em;
		const name: Line = {
			font: DISPLAY_FONTS.bold,
			size: em,
			text: "",
			color: palette.moss,
		};
		name.text = fitText(name.font, name.size, bird.comName, textRoom);
		writeCentred(picture, name, textLeft, middle - 0.5 * em, screen.colors);
		const heard: Line = {
			font: DISPLAY_FONTS.regular,
			size: 0.8 * em,
			text: `Last heard ${clock(bird.lastHeard)}`,
			color: palette.note,
		};
		heard.text = fitText(heard.font, heard.size, heard.text, textRoom);
		writeCentred(picture, heard, textLeft, middle + 0.62 * em, screen.colors);
		hits.push({
			x,
			y,
			width: columnWidth,
			height: rowHeight,
			place: { ...place, page, bird: comNameToSlug(bird.comName) },
		});
	}
	return { picture, place: { ...place, page }, pages, placeAt: hitsAt(hits) };
}

function drawTicks(
	frame: Frame,
	left: number,
	top: number,
	cellPitch: number,
	colors: DisplayColors,
) {
	for (const hour of HOURS) {
		if (!TICK_HOURS.has(hour)) continue;
		write(
			frame.picture,
			{
				font: DISPLAY_FONTS.regular,
				size: 0.62 * frame.em,
				text: hourTick(hour),
				color: frame.palette.note,
			},
			left + hour * cellPitch,
			top,
			colors,
		);
	}
}

/** Room kept clear at least above and below a view's rows, in 800 by 480 pixels. */
const BREATHING = 6;

/**
 * The day as one line over the grid's 24 hours: a hairline through the night,
 * a warm stretch from sunrise to sunset with the two times over its ends, and
 * the hours every three, centred under their ticks.
 */
function drawDayAxis(
	frame: Frame,
	left: number,
	top: number,
	pitch: number,
	gap: number,
	sun: DisplaySun | null,
	ink: boolean,
) {
	const { picture, palette, em, unit } = frame;
	const right = left + 24 * pitch - gap;
	const at = (minutes: number) =>
		Math.min(
			right,
			left + (minutes / 60) * pitch - (minutes > 0 ? gap / 2 : 0),
		);
	const lineY = top + (sun ? 1.15 : 0.3) * em;
	const label = (text: string, color: Rgb): Line => ({
		font: DISPLAY_FONTS.regular,
		size: (frame.colors === "color" ? 0.62 : 0.72) * em,
		text,
		color,
	});
	strokeLine(
		picture,
		[left, lineY],
		[right, lineY],
		1.2 * unit,
		palette.track,
		ink,
	);
	for (let hour = 0; hour <= 24; hour += 3) {
		const x = hour === 0 ? left : hour === 24 ? right : at(hour * 60);
		strokeLine(
			picture,
			[x, lineY],
			[x, lineY + 4 * unit],
			1.2 * unit,
			palette.track,
			ink,
		);
		if (hour === 24) continue;
		const tick = label(hourTick(hour), palette.note);
		writeCentred(
			picture,
			tick,
			x - widthOf(tick) / 2,
			lineY + 0.85 * em,
			frame.colors,
		);
	}
	if (!sun) return;
	const rise = at(sun.sunrise);
	const set = at(sun.sunset);
	strokeLine(
		picture,
		[rise, lineY],
		[set, lineY],
		4 * unit,
		palette.daylight,
		ink,
	);
	for (const [x, minutes, word, color] of [
		[rise, sun.sunrise, "Sunrise", palette.sunrise],
		[set, sun.sunset, "Sunset", palette.sunset],
	] as const) {
		fillDot(picture, x, lineY, 3.6 * unit, color, ink);
		const name = label(`${word} ${clock(minutesClock(minutes))}`, color);
		const from = Math.max(
			left - 2 * em,
			Math.min(right - widthOf(name), x - widthOf(name) / 2),
		);
		writeCentred(picture, name, from, top + 0.4 * em, frame.colors);
	}
}

/** HH:MM:SS for a count of minutes after midnight. */
function minutesClock(minutes: number): string {
	const hour = Math.floor(minutes / 60) % 24;
	return `${String(hour).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}:00`;
}

/** One line per bird, its hours shaded on the house heat ramp. */
async function drawActivity(
	screen: DisplayScreen,
	day: DisplayDayDetail,
	place: DisplayPlace,
	load: LoadPainting,
): Promise<DrawnScreen> {
	const frame = frameFor(screen, day, place);
	const { picture, palette, em, area, unit } = frame;
	const ink = screen.colors === "ink";
	const nameWidth = Math.min(11 * em, area.width * 0.32);
	const gap = 2 * unit;
	const cell = (area.width - nameWidth - gap * 24) / 24;
	const pitch = cell + gap;
	const axisHeight = (day.sun ? 2.45 : 1.6) * em;
	const rows = Math.max(
		1,
		Math.floor((area.height - axisHeight + gap - 2 * BREATHING * unit) / pitch),
	);
	const pages = Math.max(1, Math.ceil(day.species.length / rows));
	const page = Math.min(place.page, pages - 1);
	drawTitle(frame, "activity", page, pages);
	const shown = day.species.slice(page * rows, (page + 1) * rows);
	const cellsLeft = area.x + nameWidth + gap;
	const gridTop =
		area.y + (area.height - (axisHeight + rows * pitch - gap)) / 2;
	drawDayAxis(frame, cellsLeft, gridTop, pitch, gap, day.sun ?? null, ink);
	const heatMax = heatMaximum(day.species);
	const hits = [...frame.hits];
	for (const [index, bird] of shown.entries()) {
		const y = gridTop + axisHeight + index * pitch;
		const middle = y + cell / 2;
		const thumb = 1.5 * em;
		const painting = paintingFor(bird);
		if (painting)
			await drawFitted(
				picture,
				painting,
				{ x: area.x, y: middle - thumb / 2, width: thumb, height: thumb },
				screen.colors,
				load,
			);
		const name: Line = {
			font: DISPLAY_FONTS.bold,
			size: 0.85 * em,
			text: "",
			color: palette.moss,
		};
		const nameLeft = area.x + thumb + 0.4 * em;
		name.text = fitText(
			name.font,
			name.size,
			bird.comName,
			cellsLeft - nameLeft - 0.5 * em,
		);
		writeCentred(picture, name, nameLeft, middle, screen.colors);
		for (const hour of HOURS) {
			const count = bird.hourCounts[hour] ?? 0;
			const x = cellsLeft + hour * pitch;
			const mix = heatMix(count, heatMax);
			fillBox(
				picture,
				x,
				y,
				cell,
				cell,
				mix ? palette.heat(mix.moss) : palette.empty,
				ink,
				2 * unit,
			);
			if (!mix) continue;
			const digit: Line = {
				// Without color there is less to tell a digit from its cell.
				font:
					screen.colors === "color"
						? DISPLAY_FONTS.regular
						: DISPLAY_FONTS.bold,
				size: (screen.colors === "color" ? 0.6 : 0.72) * em,
				text: compactCount(count),
				color: mix.paperDigit ? palette.paperDigit : palette.text,
			};
			if (ink)
				fillBox(
					picture,
					x + (cell - widthOf(digit)) / 2 - unit,
					middle - digit.size * 0.45,
					widthOf(digit) + 2 * unit,
					digit.size * 0.9,
					mix.paperDigit ? [0, 0, 0] : [255, 255, 255],
					true,
				);
			writeCentred(
				picture,
				digit,
				x + (cell - widthOf(digit)) / 2,
				middle,
				screen.colors,
			);
		}
		hits.push({
			x: area.x,
			y,
			width: area.width,
			height: pitch,
			place: { ...place, page, bird: comNameToSlug(bird.comName) },
		});
	}
	return { picture, place: { ...place, page }, pages, placeAt: hitsAt(hits) };
}

/** One bird: its painting, the day's figures and its hours. */
async function drawBirdPage(
	screen: DisplayScreen,
	day: DisplayDayDetail,
	place: DisplayPlace,
	bird: DisplayBird,
	load: LoadPainting,
): Promise<DrawnScreen> {
	const frame = frameFor(screen, day, place);
	const { picture, palette, em, area, unit } = frame;
	const ink = screen.colors === "ink";
	const art = { ...area, width: area.width * 0.42 };
	art.height = Math.min(area.height, 22 * em);
	art.y = area.y + (area.height - art.height) / 2;
	const painting = paintingFor(bird, "flight");
	if (painting) await drawFitted(picture, painting, art, screen.colors, load);
	const left = area.x + art.width + 1.5 * em;
	const room = area.x + area.width - left;

	const name = fitLine(
		{
			font: DISPLAY_FONTS.bold,
			size: 1.9 * em,
			text: bird.comName,
			color: palette.moss,
		},
		room,
	);
	const binomial: Line = {
		font: DISPLAY_FONTS.italic,
		size: 0.85 * em,
		text: fitText(DISPLAY_FONTS.italic, 0.85 * em, bird.sciName, room),
		color: palette.bark,
	};
	const barsHeight = 5 * em;
	const blockHeight =
		name.size * 1.25 +
		binomial.size * 1.4 +
		1.2 * em +
		0.6 * em * 1.6 +
		1.2 * em * 1.3 +
		1.2 * em +
		barsHeight +
		0.3 * em +
		0.62 * em * 1.3;
	let top = area.y + Math.max(0, (area.height - blockHeight) / 2);
	write(picture, name, left, top, screen.colors);
	top += name.size * 1.25;
	write(picture, binomial, left, top, screen.colors);
	top += binomial.size * 1.4 + 1.2 * em;

	const figures = [
		["DETECTIONS", bird.count.toLocaleString("en-US")],
		["FIRST HEARD", clock(bird.firstHeard)],
		["LAST HEARD", clock(bird.lastHeard)],
	] as const;
	let x = left;
	for (const [label, value] of figures) {
		const kicker: Line = {
			font: DISPLAY_FONTS.bold,
			size: 0.6 * em,
			text: "",
			color: palette.moss,
		};
		// Kickers are tracked out by 0.16em, a letter at a time.
		let pen = x;
		for (const char of label) {
			write(picture, { ...kicker, text: char }, pen, top, screen.colors);
			pen += textWidth(kicker.font, kicker.size, char) + 0.16 * kicker.size;
		}
		const figure: Line = {
			font: DISPLAY_FONTS.bold,
			size: 1.2 * em,
			text: value,
			color: palette.text,
		};
		write(picture, figure, x, top + 0.6 * em * 1.6, screen.colors);
		x += Math.max(pen - x, widthOf(figure)) + 1.6 * em;
	}
	top += 0.6 * em * 1.6 + 1.2 * em * 1.3 + 1.2 * em;

	const peak = Math.max(...bird.hourCounts, 1);
	const barGap = 2 * unit;
	const barWidth = (room - barGap * 23) / 24;
	for (const hour of HOURS) {
		const count = bird.hourCounts[hour] ?? 0;
		if (count === 0) continue;
		const share = count / peak;
		const height = Math.max(share * barsHeight, barsHeight * 0.08);
		fillBox(
			picture,
			left + hour * (barWidth + barGap),
			top + barsHeight - height,
			barWidth,
			height,
			// Bars compare a bird with itself, linearly, as on the bird page.
			palette.heat(heatMossAt(share)),
			ink,
		);
	}
	fillBox(
		picture,
		left,
		top + barsHeight,
		room,
		Math.max(1, unit),
		palette.track,
		ink,
	);
	drawTicks(
		frame,
		left,
		top + barsHeight + 0.3 * em,
		barWidth + barGap,
		screen.colors,
	);
	return { picture, place, pages: 1, placeAt: hitsAt(frame.hits) };
}

/** Any place on a screen of any size. A bird no longer in the day shows the view it was opened from. */
export async function drawPlace(
	screen: DisplayScreen,
	place: DisplayPlace,
	day: DisplayDayDetail,
	load: LoadPainting,
): Promise<DrawnScreen> {
	const bird = place.bird
		? day.species.find((b) => comNameToSlug(b.comName) === place.bird)
		: undefined;
	if (bird) return drawBirdPage(screen, day, place, bird, load);
	const shown = { ...place, bird: null };
	if (shown.view === "list") return drawList(screen, day, shown, load);
	if (shown.view === "activity") return drawActivity(screen, day, shown, load);
	return drawBirds(screen, day, load);
}

/** The day's birds, sized by how often each was heard, on a screen of any size. */
export async function drawDay(
	screen: DisplayScreen,
	day: DisplayDay,
	load: LoadPainting,
): Promise<Picture> {
	return (await drawBirds(screen, day, load)).picture;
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
	if (colors === "ink") return packBits(picture, "black");
	return colors === "gray" ? packGrays(picture, "black") : packRgb565(picture);
}
