import assert from "node:assert/strict";
import { test } from "node:test";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
	type InsightRow,
	LocationInsights,
	RareInsights,
	weekLabel,
	withArticle,
} from "~/components/species-filter/species-filter-insights.tsx";
import type {
	SpeciesFilterRow,
	SpeciesGroupState,
} from "~/lib/species-filter-data.ts";
import { TestRouter } from "~/lib/test-router.tsx";
import { SAMPLE_WEEK } from "~/lib/test-species-week.ts";

const heard = (detections: number): SpeciesFilterRow["history"] => ({
	detections,
	maxConfidence: null,
	lastSeen: null,
	recordings: detections,
});

const ROWS: InsightRow[] = [
	{
		sciName: "A a",
		comName: "Robin",
		group: "birds",
		week: "allowed",
		history: heard(40),
		outcome: { kind: "recorded", group: "birds" },
	},
	{
		sciName: "B b",
		comName: "Dickcissel",
		group: "birds",
		week: "rare",
		history: heard(3),
		outcome: { kind: "rare", minimum: 0.85 },
	},
	{
		sciName: "E e",
		comName: "Sora",
		group: "birds",
		week: "rare",
		history: heard(0),
		outcome: { kind: "rare", minimum: 0.85 },
	},
	{
		sciName: "C c",
		comName: "Coyote",
		group: "wild_mammals",
		week: "allowed",
		history: heard(0),
		outcome: { kind: "recorded", group: "wild_mammals" },
	},
	{
		sciName: "D d",
		comName: "Kiwi",
		group: "birds",
		week: "away",
		history: heard(0),
		outcome: { kind: "away" },
	},
];
const GROUP = (key: string, label: string): SpeciesGroupState => ({
	key,
	label,
	description: "",
	recommended: false,
	default: true,
	enabled: true,
	species: 1,
	unit: "species",
});
const GROUPS = [
	GROUP("birds", "Birds"),
	GROUP("wild_mammals", "Wild mammals"),
	{ ...GROUP("insects", "Insects"), enabled: false },
];
const WEEK = {
	...SAMPLE_WEEK,
	week: 47,
	possible: 3,
	rare: 1,
	latitude: 42.44,
	longitude: -76.5,
	changes: { arrived: [], gone: ["D d"], arriving: [], leaving: ["B b"] },
};

function html(node: ReactNode): string {
	return renderToStaticMarkup(
		<QueryClientProvider client={new QueryClient()}>
			<TestRouter>{node}</TestRouter>
		</QueryClientProvider>,
	);
}

test("weeks read as a month and its week", () => {
	assert.equal(weekLabel(1), "Jan, week 1");
	assert.equal(weekLabel(47), "Dec, week 3");
});

test("the location tab counts this week by group and names what changes", () => {
	const page = html(
		<LocationInsights
			week={WEEK}
			rows={ROWS}
			groups={GROUPS}
			onShowSpecies={() => {}}
		/>,
	);
	assert.match(page, /Dec, week 3/);
	assert.match(page, /42\.44° N, 76\.50° W/);
	assert.doesNotMatch(page, /href="\/station"/);
	assert.match(
		page,
		/>4<\/span><span class="text-muted-foreground text-sm">species</,
	);
	// Birds counts the rare ones too; Insects is off, so no bar.
	assert.match(page, /data-group="birds".*?>3<\/span><\/li>/);
	assert.match(page, /data-group="wild_mammals".*?>1<\/span><\/li>/);
	assert.doesNotMatch(page, /data-group="insects"/);
	assert.match(page, /Left \(1\):.*Kiwi/);
	assert.match(page, /Leaving \(1\):.*Dickcissel/);
	assert.doesNotMatch(page, /Arrived \(/);
	assert.match(page, /Species by week/);
});

test("the rare tab shows both bars and lists only the rare species", () => {
	const page = html(
		<RareInsights
			week={WEEK}
			rows={ROWS}
			groups={GROUPS}
			minimum={0.7}
			rareMinimum={0.85}
			onShowSpecies={() => {}}
		/>,
	);
	assert.match(page.replaceAll("<!-- -->", ""), /saved from 70%/);
	assert.match(page.replaceAll("<!-- -->", ""), /saved\s+from 85%/);
	assert.match(
		page.replaceAll("<!-- -->", ""),
		/A call scored 77% is saved for a Robin,\s*but not for a Dickcissel/,
	);
	assert.match(page.replaceAll("<!-- -->", ""), />2 species</);
	// Every unusual species is a chip, heard or not.
	assert.match(page, />Dickcissel</);
	assert.match(page, />Sora</);
	assert.doesNotMatch(page, />Robin<\/button>/);
});

test("without a location the tabs say how to set one", () => {
	const page = html(
		<LocationInsights
			week={{ state: "unknown" }}
			rows={[]}
			groups={[]}
			onShowSpecies={() => {}}
		/>,
	);
	assert.match(page, /Set the station&#x27;s location on the Station page/);
	assert.match(
		html(
			<RareInsights
				week={null}
				rows={[]}
				groups={[]}
				minimum={0.7}
				rareMinimum={0.85}
				onShowSpecies={() => {}}
			/>,
		),
		/aria-busy="true"/,
	);
});

test("a name takes the article it sounds like", () => {
	assert.equal(withArticle("American Goldfinch"), "an American Goldfinch");
	assert.equal(withArticle("Dickcissel"), "a Dickcissel");
	assert.equal(withArticle("Eurasian Wigeon"), "a Eurasian Wigeon");
	assert.equal(withArticle("Unicolored Jay"), "a Unicolored Jay");
	assert.equal(withArticle("Upland Sandpiper"), "an Upland Sandpiper");
});

test("each tab loads under its own card titles", () => {
	const props = { week: null, rows: [], groups: [], onShowSpecies: () => {} };
	const headings = (page: string) =>
		[...page.matchAll(/<section[^>]*aria-label="([^"]+)"/g)].map(
			(match) => match[1],
		);
	assert.deepEqual(headings(html(<LocationInsights {...props} />)), [
		"Map",
		"Species here",
		"Species by week",
	]);
	assert.deepEqual(
		headings(
			html(<RareInsights {...props} minimum={0.7} rareMinimum={0.85} />),
		),
		["Unusual this week", "Score needed", "Unusual species by week"],
	);
});
