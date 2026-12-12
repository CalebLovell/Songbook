import {
	collageBirdsFrom,
	collagePhotosFrom,
	type ShownCollageBird,
	showCollageBirds,
} from "~/lib/collage-birds.ts";
import type { Highlight, SpeciesHighlightKind } from "~/lib/highlights-data.ts";
import { illustrationUrlFor, paintedBoundsFor } from "~/lib/illustrations.ts";
import { plural } from "~/lib/number-format.ts";
import type { PaintedBounds } from "~/lib/painted-species.ts";
import { hourLabel } from "~/lib/time-ago.ts";
import { periodTitle } from "~/lib/timeline-periods.ts";

export const SHARE_IMAGE_WIDTH = 1080;
export const SHARE_IMAGE_HEIGHT = 1920;
const TOP_BIRDS = 5;

/** Most notable first; when space runs short, the last ones give way first. */
const SECTION_ORDER: {
	kind: SpeciesHighlightKind;
	label: string;
	/** Used when the section holds more than one bird. */
	many?: string;
}[] = [
	{ kind: "new", label: "New" },
	{ kind: "rare", label: "Rare" },
	{ kind: "returned", label: "Returned" },
	{ kind: "vocal", label: "Vocal" },
	{ kind: "after-dark", label: "After dark" },
	{ kind: "consistent", label: "Regular", many: "Regulars" },
	{ kind: "routine", label: "Gone quiet" },
];

export type ShareImageInput = {
	heading: string[];
	stationName?: string;
	species: number;
	detections: number;
	peakHour: number | null;
	birds: { comName: string; sciName: string; count: number }[];
	highlights: Highlight[];
	highlightSciNames: Record<string, string>;
};

export type ShareImageArt =
	| { kind: "painting"; url: string; bounds: PaintedBounds }
	| { kind: "photo"; url: string }
	| null;

export type ShareImageRow = {
	comName: string;
	art: ShareImageArt;
	count: string;
};

export type ShareImageStat = { label: string; value: string };

export type ShareImageBird = { comName: string; art: ShareImageArt };

export type ShareImageSection = {
	label: string;
	total: number;
	birds: ShareImageBird[];
};

type ShareImageFrame = {
	title: string;
	stationName: string | null;
	alt: string;
	fileName: string;
};

export type TopBirdsImageModel = ShareImageFrame & {
	kind: "top-birds";
	collage: ShownCollageBird[];
	rows: ShareImageRow[];
	stats: ShareImageStat[];
};

export type HighlightsImageModel = ShareImageFrame & {
	kind: "highlights";
	sections: ShareImageSection[];
};

export type ShareImageModel = TopBirdsImageModel | HighlightsImageModel;

export type ShareImages = {
	topBirds: TopBirdsImageModel;
	highlights: HighlightsImageModel | null;
};

export function artFor(sciName: string): ShareImageArt {
	const url = illustrationUrlFor(sciName);
	if (!url) return null;
	const bounds = paintedBoundsFor(url);
	return bounds ? { kind: "painting", url, bounds } : { kind: "photo", url };
}

function busiestRows(birds: ShareImageInput["birds"]): ShareImageRow[] {
	return [...birds]
		.sort((a, b) => b.count - a.count)
		.slice(0, TOP_BIRDS)
		.map(({ comName, sciName, count }) => ({
			comName,
			count: count.toLocaleString(),
			art: artFor(sciName),
		}));
}

function highlightSections({
	highlights,
	highlightSciNames,
}: ShareImageInput): ShareImageSection[] {
	return SECTION_ORDER.flatMap(({ kind, label, many }) => {
		const highlight = highlights.find((h) => h.kind === kind);
		if (!highlight || !("birds" in highlight) || highlight.birds.length === 0)
			return [];
		return [
			{
				label: many ? plural(highlight.total, label, many) : label,
				total: highlight.total,
				birds: highlight.birds.map(({ comName }) => {
					const sciName = highlightSciNames[comName];
					return { comName, art: sciName ? artFor(sciName) : null };
				}),
			},
		];
	});
}

function collageFor(
	birds: ShareImageInput["birds"],
	mixSeed: number,
): ShownCollageBird[] {
	const painted = collageBirdsFrom(birds);
	return painted.length > 0
		? showCollageBirds(painted, mixSeed)
		: collagePhotosFrom(birds);
}

function fileSlug(parts: string[]): string {
	return parts
		.join(" ")
		.toLowerCase()
		.replaceAll(/[^a-z0-9]+/g, "-")
		.replaceAll(/^-|-$/g, "");
}

export function buildShareImages(
	input: ShareImageInput,
	mixSeed: number,
): ShareImages | null {
	if (input.birds.length === 0 || input.detections === 0) return null;

	const title = periodTitle(input.heading);
	const stationName = input.stationName?.trim() || null;
	const fileName = (nameParts: string[]) =>
		`${fileSlug(["songbook", ...input.heading, ...nameParts])}.png`;

	const rows = busiestRows(input.birds);
	const stats = [
		{
			label: plural(input.detections, "Detection"),
			value: input.detections.toLocaleString(),
		},
		{ label: "Species", value: input.species.toLocaleString() },
		...(input.peakHour === null
			? []
			: [{ label: "Peak hour", value: hourLabel(input.peakHour) }]),
	];
	const topBirds: TopBirdsImageModel = {
		kind: "top-birds",
		title,
		stationName,
		collage: collageFor(input.birds, mixSeed),
		rows,
		stats,
		alt: [
			title,
			rows.map((row) => `${row.comName} ${row.count}`).join(", "),
			stats.map(({ label, value }) => `${label} ${value}`).join(", "),
		].join(". "),
		fileName: fileName(["top", "birds"]),
	};

	const sections = highlightSections(input);
	const highlights: HighlightsImageModel | null =
		sections.length === 0
			? null
			: {
					kind: "highlights",
					title,
					stationName,
					sections,
					alt: [
						title,
						...sections.map(
							({ label, birds }) =>
								`${label}: ${birds.map((bird) => bird.comName).join(", ")}`,
						),
					].join(". "),
					fileName: fileName(["highlights"]),
				};

	return { topBirds, highlights };
}
