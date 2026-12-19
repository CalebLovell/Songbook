import assert from "node:assert/strict";
import { test } from "node:test";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
	LocationInsights,
	RareInsights,
	weekLabel,
} from "~/components/species-filter/species-filter-insights.tsx";
import { SAMPLE_WEEK } from "~/components/species-filter/species-filter-overview.tsx";
import type {
	SpeciesFilterRow,
	SpeciesGroupState,
} from "~/lib/species-filter-data.ts";

type Row = Pick<SpeciesFilterRow, "sciName" | "comName" | "group" | "week">;

const ROWS: Row[] = [
	{ sciName: "A a", comName: "Robin", group: "birds", week: "allowed" },
	{ sciName: "B b", comName: "Dickcissel", group: "birds", week: "rare" },
	{ sciName: "C c", comName: "Coyote", group: "wild_mammals", week: "allowed" },
	{ sciName: "D d", comName: "Kiwi", group: "birds", week: "away" },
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
	GROUP("insects", "Insects"),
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
			{node}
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
	assert.match(page, /This week · Dec, week 3/);
	assert.match(page, /42\.44° N, 76\.50° W/);
	// Birds counts the rare one too; Insects has none, so no tile.
	assert.match(page, /data-group="birds"[^>]*><span[^>]*>2</);
	assert.match(page, /data-group="wild_mammals"[^>]*><span[^>]*>1</);
	assert.doesNotMatch(page, /data-group="insects"/);
	assert.match(page, /Gone since last week.*Kiwi/);
	assert.match(page, /Leaving next week.*Dickcissel/);
	assert.doesNotMatch(page, /New this week/);
	assert.match(page, /Birds possible here, week by week/);
});

test("the rare tab shows both bars and lists only the rare species", () => {
	const page = html(
		<RareInsights
			week={WEEK}
			rows={ROWS}
			minimum={0.7}
			rareMinimum={0.85}
			onShowSpecies={() => {}}
		/>,
	);
	assert.match(page, /70% or more/);
	assert.match(page, /85% or more/);
	assert.match(page, /Unusual here this week · 1/);
	assert.match(page, />Dickcissel</);
	assert.doesNotMatch(page, />Robin</);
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
	assert.match(page, /Set the station&#x27;s location in Settings/);
	assert.match(
		html(
			<RareInsights
				week={null}
				rows={[]}
				minimum={0.7}
				rareMinimum={0.85}
				onShowSpecies={() => {}}
			/>,
		),
		/aria-busy="true"/,
	);
});
