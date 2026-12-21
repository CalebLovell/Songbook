import type { ShareImageArt, ShareImageSection } from "~/lib/share-image.ts";
import {
	flowNames,
	type MeasureText,
	wrapName,
} from "~/lib/share-image-text.ts";

export const SECTION_HEADING_HEIGHT = 74;
const PLATE_GAP = 30;
const COMPACT_GAP = 18;

const NAME_SIZE = 30;
const NAME_LINE = 35;
const PLATE_ACROSS = [2, 3, 4, 5];
const PLATE_LARGEST = 330;
const PLATE_SMALLEST = 104;
const PLATE_STEP = 6;

const COMPACT_NAME_SIZE = 28;
const COMPACT_LINE = 31;
const COMPACT_COLUMN_GAP = 28;
const COMPACT_LARGEST = 120;
const COMPACT_SMALLEST = 52;
const COMPACT_STEP = 4;

const LIST_SIZES = [30, 28];
const LIST_FLOOR = 1;

export type SectionsArea = {
	left: number;
	top: number;
	width: number;
	height: number;
};

export type Box = { x: number; y: number; width: number; height: number };

export type SectionOp =
	| { kind: "heading"; y: number; total: string; label: string }
	| { kind: "art"; art: ShareImageArt; box: Box; align: "bottom" | "center" }
	| {
			kind: "name";
			text: string;
			x: number;
			y: number;
			size: number;
			align: "left" | "center";
	  }
	| {
			kind: "names";
			lines: string[][];
			x: number;
			y: number;
			size: number;
			lineHeight: number;
	  };

export type SectionsPlan = {
	ops: SectionOp[];
	height: number;
	/** Indexes of the sections written as a list of names, without paintings. */
	lists: number[];
};

type Layout =
	| { kind: "plate"; across: number; painting: number }
	| { kind: "compact"; thumb: number };

type Choice = {
	layout: Layout;
	lists: Set<number>;
	listSize: number;
	listCaps?: number[];
};

type Built = { height: number; ops: (top: number) => SectionOp[] };

function buildSection(
	section: ShareImageSection,
	asList: boolean,
	choice: Choice,
	cap: number | undefined,
	area: SectionsArea,
	measure: MeasureText,
): Built {
	const { left, width } = area;
	const heading = (y: number): SectionOp => ({
		kind: "heading",
		y,
		total: section.total.toLocaleString(),
		label: section.label,
	});

	if (asList) {
		const size = choice.listSize;
		const lineHeight = size + 12;
		const shown = section.birds.slice(0, cap).map((bird) => bird.comName);
		const rest = section.total - shown.length;
		const lines = flowNames(
			measure,
			rest > 0 ? [...shown, `and ${rest} more`] : shown,
			size,
			width,
		);
		return {
			height: SECTION_HEADING_HEIGHT + lines.length * lineHeight + 14,
			ops: (top) => [
				heading(top),
				{
					kind: "names",
					lines,
					x: left,
					y: top + SECTION_HEADING_HEIGHT + size * 0.85,
					size,
					lineHeight,
				},
			],
		};
	}

	const { layout } = choice;
	if (layout.kind === "plate") {
		const tile = width / layout.across;
		const maxLines = layout.across >= 4 ? 3 : 2;
		const rows: ShareImageSection["birds"][] = [];
		for (let i = 0; i < section.birds.length; i += layout.across)
			rows.push(section.birds.slice(i, i + layout.across));
		const named = rows.map((row) =>
			row.map(
				(bird) =>
					wrapName(measure, bird.comName, NAME_SIZE, tile - 14, maxLines) ?? [
						bird.comName,
					],
			),
		);
		const rowLines = named.map((row) =>
			Math.max(1, ...row.map((lines) => lines.length)),
		);
		const rowHeights = rowLines.map(
			(lines) => layout.painting + 16 + lines * NAME_LINE + 18,
		);
		return {
			height: SECTION_HEADING_HEIGHT + rowHeights.reduce((a, b) => a + b, 0),
			ops: (top) => {
				const ops: SectionOp[] = [heading(top)];
				let y = top + SECTION_HEADING_HEIGHT;
				for (const [r, row] of rows.entries()) {
					for (const [i, bird] of row.entries()) {
						const x = left + i * tile;
						ops.push({
							kind: "art",
							art: bird.art,
							box: { x: x + 10, y, width: tile - 20, height: layout.painting },
							align: "bottom",
						});
						const lines = named[r][i];
						const offset = ((rowLines[r] - lines.length) * NAME_LINE) / 2;
						for (const [l, text] of lines.entries())
							ops.push({
								kind: "name",
								text,
								x: x + tile / 2,
								y:
									y +
									layout.painting +
									16 +
									NAME_SIZE * 0.8 +
									offset +
									l * NAME_LINE,
								size: NAME_SIZE,
								align: "center",
							});
					}
					y += rowHeights[r];
				}
				return ops;
			},
		};
	}

	const columns = section.birds.length === 1 ? 1 : 2;
	const column = (width - COMPACT_COLUMN_GAP * (columns - 1)) / columns;
	const thumb = layout.thumb;
	const items = section.birds.map((bird) => ({
		bird,
		lines: wrapName(
			measure,
			bird.comName,
			COMPACT_NAME_SIZE,
			column - thumb - 18,
			2,
		) ?? [bird.comName],
	}));
	const rows: (typeof items)[] = [];
	for (let i = 0; i < items.length; i += columns)
		rows.push(items.slice(i, i + columns));
	const rowHeights = rows.map((row) =>
		Math.max(
			thumb + 10,
			...row.map((item) => item.lines.length * COMPACT_LINE + 10),
		),
	);
	return {
		height: SECTION_HEADING_HEIGHT + rowHeights.reduce((a, b) => a + b, 0),
		ops: (top) => {
			const ops: SectionOp[] = [heading(top)];
			let y = top + SECTION_HEADING_HEIGHT;
			for (const [r, row] of rows.entries()) {
				for (const [c, { bird, lines }] of row.entries()) {
					const x = left + c * (column + COMPACT_COLUMN_GAP);
					ops.push({
						kind: "art",
						art: bird.art,
						box: {
							x,
							y: y + (rowHeights[r] - thumb) / 2,
							width: thumb,
							height: thumb,
						},
						align: "center",
					});
					const first =
						y +
						rowHeights[r] / 2 +
						COMPACT_NAME_SIZE * 0.34 -
						((lines.length - 1) * COMPACT_LINE) / 2;
					for (const [l, text] of lines.entries())
						ops.push({
							kind: "name",
							text,
							x: x + thumb + 18,
							y: first + l * COMPACT_LINE,
							size: COMPACT_NAME_SIZE,
							align: "left",
						});
				}
				y += rowHeights[r];
			}
			return ops;
		},
	};
}

function build(
	sections: ShareImageSection[],
	choice: Choice,
	area: SectionsArea,
	measure: MeasureText,
): Built {
	const built = sections.map((section, i) =>
		buildSection(
			section,
			choice.lists.has(i),
			choice,
			choice.listCaps?.[i],
			area,
			measure,
		),
	);
	const gap = choice.layout.kind === "plate" ? PLATE_GAP : COMPACT_GAP;
	return {
		height:
			built.reduce((sum, section) => sum + section.height, 0) +
			gap * Math.max(0, built.length - 1),
		ops: (top) => {
			const ops: SectionOp[] = [];
			let y = top;
			for (const section of built) {
				ops.push(...section.ops(y));
				y += section.height + gap;
			}
			return ops;
		},
	};
}

function namesFit(
	sections: ShareImageSection[],
	lists: Set<number>,
	measure: MeasureText,
	size: number,
	width: number,
	maxLines: number,
): boolean {
	return sections.every(
		(section, i) =>
			lists.has(i) ||
			section.birds.every(
				(bird) =>
					wrapName(measure, bird.comName, size, width, maxLines) !== null,
			),
	);
}

/** The largest paintings every pictured section can share, or null when none fit. */
function pictured(
	sections: ShareImageSection[],
	lists: Set<number>,
	area: SectionsArea,
	measure: MeasureText,
): Choice | null {
	const fits = (layout: Layout) => {
		const choice = { layout, lists, listSize: LIST_SIZES[0] };
		return build(sections, choice, area, measure).height <= area.height
			? choice
			: null;
	};

	let best: Choice | null = null;
	let bestPainting = 0;
	for (const across of PLATE_ACROSS) {
		const tile = area.width / across;
		const maxLines = across >= 4 ? 3 : 2;
		if (!namesFit(sections, lists, measure, NAME_SIZE, tile - 14, maxLines))
			continue;
		const largest = Math.min(Math.floor(tile * 0.82), PLATE_LARGEST);
		for (
			let painting = largest;
			painting >= PLATE_SMALLEST;
			painting -= PLATE_STEP
		) {
			const choice = fits({ kind: "plate", across, painting });
			if (choice) {
				if (painting > bestPainting) {
					best = choice;
					bestPainting = painting;
				}
				break;
			}
		}
	}
	if (best) return best;

	const column = (area.width - COMPACT_COLUMN_GAP) / 2;
	for (
		let thumb = COMPACT_LARGEST;
		thumb >= COMPACT_SMALLEST;
		thumb -= COMPACT_STEP
	) {
		if (
			!namesFit(
				sections,
				lists,
				measure,
				COMPACT_NAME_SIZE,
				column - thumb - 18,
				2,
			)
		)
			continue;
		const choice = fits({ kind: "compact", thumb });
		if (choice) return choice;
	}
	return null;
}

/**
 * Lays out the highlight sections in the area. Every section keeps its
 * paintings while the card can hold them; when it can't, the section with the
 * most birds (the less notable one on a tie) becomes a list of names, and the
 * rest are fitted again. Only when every section is a list and the names still
 * overflow do they step down a size, and then the least notable lists end
 * "and N more".
 */
export function planSections(
	sections: ShareImageSection[],
	area: SectionsArea,
	measure: MeasureText,
): SectionsPlan {
	const lists = new Set<number>();
	let choice: Choice | null = null;
	while (!choice) {
		choice = pictured(sections, lists, area, measure);
		if (choice) break;
		let biggest = -1;
		for (const [i, section] of sections.entries()) {
			if (lists.has(i)) continue;
			if (biggest < 0 || section.birds.length >= sections[biggest].birds.length)
				biggest = i;
		}
		if (biggest < 0) break;
		lists.add(biggest);
	}

	if (!choice) {
		const allLists = (listSize: number, listCaps?: number[]): Choice => ({
			layout: { kind: "compact", thumb: COMPACT_SMALLEST },
			lists,
			listSize,
			listCaps,
		});
		choice =
			LIST_SIZES.map((size) => allLists(size)).find(
				(c) => build(sections, c, area, measure).height <= area.height,
			) ?? null;
		if (!choice) {
			const caps = sections.map((section) => section.birds.length);
			const smallest = LIST_SIZES.at(-1) ?? NAME_SIZE;
			for (;;) {
				const trial = allLists(smallest, caps);
				if (build(sections, trial, area, measure).height <= area.height) {
					choice = trial;
					break;
				}
				let i = sections.length - 1;
				while (i > 0 && caps[i] <= LIST_FLOOR) i--;
				if (caps[i] <= LIST_FLOOR) {
					choice = trial;
					break;
				}
				caps[i]--;
			}
		}
	}

	const built = build(sections, choice, area, measure);
	const top = area.top + Math.max(0, (area.height - built.height) / 2);
	return {
		ops: built.ops(top),
		height: built.height,
		lists: [...lists].sort((a, b) => a - b),
	};
}
