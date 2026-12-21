import {
	Activity,
	AudioWaveform,
	CalendarRange,
	Feather,
	Lightbulb,
	type LucideIcon,
	RadioTower,
	SearchCheck,
	Settings,
	SlidersHorizontal,
} from "lucide-react";

import { PAGE_HEADERS } from "~/lib/page-headers.ts";

export type SitePage = {
	label: string;
	to: string;
	icon: LucideIcon;
	gated?: boolean;
	keywords?: string[];
	header: { title: string; description: string };
};

export const SITE_PAGES: readonly SitePage[] = [
	{
		label: "Today",
		to: "/today",
		icon: Activity,
		header: PAGE_HEADERS.today,
	},
	{
		label: "Timeline",
		to: "/timeline",
		icon: CalendarRange,
		header: {
			title: PAGE_HEADERS.timeline.missingSection,
			description: PAGE_HEADERS.timeline.missingDescription,
		},
	},
	{
		label: "All Birds",
		to: "/birds",
		icon: Feather,
		header: {
			title: PAGE_HEADERS.birds.title,
			description: PAGE_HEADERS.birds.sectionDescription,
		},
	},
	{ label: "Learn", to: "/learn", icon: Lightbulb, header: PAGE_HEADERS.learn },
	{
		label: "Verify Birds",
		to: "/review",
		icon: SearchCheck,
		gated: true,
		keywords: ["review", "confirm", "correct", "rare", "unsure"],
		header: PAGE_HEADERS.review,
	},
	{
		label: "All Detections",
		to: "/detections",
		icon: AudioWaveform,
		gated: true,
		header: PAGE_HEADERS.detections,
	},
	{
		label: "Station Health",
		to: "/station",
		icon: RadioTower,
		gated: true,
		keywords: [
			"updates",
			"automatic updates",
			"version",
			"release",
			"upgrade",
			"backup",
			"restore",
			"detection",
			"settings",
		],
		header: PAGE_HEADERS.station,
	},
	{
		label: "Species Filter",
		to: "/species-filter",
		icon: SlidersHorizontal,
		gated: true,
		header: PAGE_HEADERS.speciesFilter,
	},
	{
		label: "Settings",
		to: "/settings",
		icon: Settings,
		gated: true,
		keywords: ["preferences", "options"],
		header: PAGE_HEADERS.settings,
	},
];

const MAX_TYPO_DISTANCE = 2;

function firstSegment(pathname: string): string {
	return pathname.split("/").find(Boolean)?.toLowerCase() ?? "";
}

function slugOf(page: SitePage): string {
	return page.to.slice(1);
}

function editDistance(a: string, b: string): number {
	let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
	for (let i = 1; i <= a.length; i++) {
		const current = [i];
		for (let j = 1; j <= b.length; j++) {
			const substitution = previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1);
			current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, substitution);
		}
		previous = current;
	}
	return previous[b.length];
}

export function sitePageFor(pathname: string): SitePage | undefined {
	const segment = firstSegment(pathname) || "today";
	return SITE_PAGES.find((page) => slugOf(page) === segment);
}

export function closestSitePage(pathname: string): SitePage | undefined {
	const segment = firstSegment(pathname);
	if (!segment) return undefined;

	let best: { page: SitePage; distance: number } | undefined;
	for (const page of SITE_PAGES) {
		const slug = slugOf(page);
		const distance = editDistance(segment, slug);
		const limit = Math.min(MAX_TYPO_DISTANCE, Math.floor(slug.length / 3));
		if (distance > limit) continue;
		if (!best || distance < best.distance) best = { page, distance };
	}
	return best?.page;
}
