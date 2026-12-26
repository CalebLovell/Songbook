import assert from "node:assert/strict";
import { test } from "node:test";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";

import {
	CheckCard,
	ListTools,
} from "~/components/species-filter/species-filter-overview.tsx";
import {
	dialogContent,
	SpeciesFilterPage,
} from "~/components/species-filter/species-filter-page.tsx";
import {
	type SpeciesFilterPageData,
	speciesFilterResetInput,
} from "~/lib/species-filter-data.ts";
import { speciesFilterWorkspaceSearchSchema } from "~/lib/species-filter-workspace.ts";
import { TestRouter } from "~/lib/test-router.tsx";
import { SAMPLE_WEEK } from "~/lib/test-species-week.ts";

function check(check: "location" | "rare", on: boolean | null) {
	return renderToStaticMarkup(
		<CheckCard check={check} on={on} onCheck={() => {}} />,
	);
}

test("Location and Rare species each get a card with one switch row", () => {
	const location = check("location", true);
	const rare = check("rare", false);
	assert.match(location, /data-check="location"/);
	assert.match(location, /aria-checked="true"[^>]*>On</);
	assert.match(rare, /aria-checked="true"[^>]*>Off</);
	assert.match(rare, /only while Location is on/);
});

test("the list tools are Import, Export and Reset all filters", () => {
	const html = renderToStaticMarkup(
		<ListTools
			lists
			onImport={() => {}}
			onExport={() => {}}
			onReset={() => {}}
		/>,
	);
	for (const label of ["Import lists", "Export lists", "Reset all filters"]) {
		assert.match(html, new RegExp(`aria-label="${label}"`));
	}
});

test("a loading check card shows its text and holds only its switch in a shell", () => {
	const text = (html: string) => html.match(/<p[^>]*>.*?<\/p>/)?.[0];
	for (const name of ["location", "rare"] as const) {
		const html = check(name, null);
		assert.match(html, /aria-busy="true"/);
		assert.equal(html.match(/role="radiogroup"/g)?.length, 1);
		assert.equal(html.match(/animate-pulse/g)?.length, 1);
		assert.ok(text(html));
		assert.equal(text(html), text(check(name, true)));
	}
});

const PAGE: SpeciesFilterPageData = {
	revision: "r1",
	rows: [
		{
			sciName: "Spiza americana",
			comName: "Dickcissel",
			custom: false,
			excluded: true,
			whitelisted: false,
			history: {
				detections: 0,
				maxConfidence: null,
				lastSeen: null,
				recordings: 0,
			},
			group: "birds",
			week: "allowed",
		},
		{
			sciName: "Setophaga pinus",
			comName: "Pine Warbler",
			custom: false,
			excluded: false,
			whitelisted: false,
			history: {
				detections: 0,
				maxConfidence: null,
				lastSeen: null,
				recordings: 0,
			},
			group: "birds",
			week: "rare",
		},
		{
			sciName: "Canis familiaris",
			comName: "Dog",
			custom: false,
			excluded: false,
			whitelisted: false,
			history: {
				detections: 0,
				maxConfidence: null,
				lastSeen: null,
				recordings: 0,
			},
			group: "domestic",
			week: "allowed",
		},
	],
	unresolved: { custom: [], excluded: [], whitelisted: [] },
	customMode: false,
	listFiles: { custom: false, excluded: true, whitelisted: false },
	groups: [
		{
			key: "birds",
			label: "Birds",
			description: "Every bird the model knows.",
			recommended: false,
			default: true,
			enabled: true,
			species: 2,
			unit: "species",
		},
		{
			key: "domestic",
			label: "Domestic mammals",
			description: "Dogs and cats.",
			recommended: false,
			default: false,
			enabled: false,
			species: 1,
			unit: "species",
		},
	],
	locationFilter: true,
	rareSpeciesCheck: true,
	minimum: 0.7,
	rareMinimum: 0.85,
	modelSpecies: 3,
	week: { ...SAMPLE_WEEK, week: 48, possible: 3, rare: 1 },
};

function page(url: string, data: SpeciesFilterPageData | null = PAGE) {
	const search = speciesFilterWorkspaceSearchSchema.parse(
		Object.fromEntries(new URLSearchParams(url)),
	);
	return renderToStaticMarkup(
		<QueryClientProvider client={new QueryClient()}>
			<TestRouter>
				<SpeciesFilterPage
					initialData={data ?? undefined}
					search={search}
					onSearchChange={() => {}}
				/>
			</TestRouter>
		</QueryClientProvider>,
	);
}

test("the page opens on the Groups tab, with the four tabs in check order", () => {
	const html = page("");
	assert.match(html, /aria-checked="true"[^>]*aria-label="Groups"/);
	const tabs = ["Groups", "Location", "Rare", "Exceptions"].map((label) =>
		html.indexOf(`aria-label="${label}"`),
	);
	assert.ok(tabs.every((index) => index > 0));
	assert.deepEqual(
		[...tabs].sort((a, b) => a - b),
		tabs,
	);
	assert.match(html, /data-group="birds"/);
	assert.doesNotMatch(html, /Search…/);
	assert.match(html, /aria-label="Reset all filters"/);
	assert.doesNotMatch(html, /aria-label="Import lists"/);
	assert.doesNotMatch(html, /Installed species/);
});

test("each check has its own tab", () => {
	assert.match(page("tab=rare"), /data-check="rare"/);
	const groups = page("tab=groups");
	assert.match(groups, /data-group="birds"/);
	assert.doesNotMatch(groups, /data-check=/);
});

test("the Exceptions tab shows search, sort, Show and the table with its legend", () => {
	const html = page("tab=exceptions&show=all");
	assert.match(html, /aria-checked="true"[^>]*aria-label="Exceptions"/);
	assert.match(html, /aria-label="Reset all filters"/);
	assert.match(html, /Search…/);
	assert.match(html, /aria-label="Show species"/);
	assert.doesNotMatch(html, /This week:/);
	assert.match(html, /aria-label="Installed species"/);
	assert.match(html, />Never</);
	assert.match(html, />Rare here · needs 85%</);
	assert.match(html, />Off · Domestic mammals</);
});

test("Show narrows the table to that outcome", () => {
	const recorded = page("tab=exceptions");
	assert.match(recorded, /Pine Warbler/);
	assert.doesNotMatch(recorded, /Dickcissel/);
	assert.doesNotMatch(recorded, />Dog</);
	const dropped = page("tab=exceptions&show=not-saved");
	assert.match(dropped, /Dickcissel/);
	assert.match(dropped, />Dog</);
	assert.doesNotMatch(dropped, /Pine Warbler/);
	const overrides = page("tab=exceptions&show=exceptions");
	assert.match(overrides, /Dickcissel/);
	assert.doesNotMatch(overrides, /Pine Warbler/);
});

test("the loading page keeps the tabs and the tab's card", () => {
	const html = page("tab=location", null);
	assert.match(html, /aria-label="Exceptions"/);
	// The Location tab: its switch card plus the map, week and chart shells.
	assert.equal(html.match(/<section aria-busy="true"/g)?.length, 4);
});

test("Only these warns that every other species stops being saved", () => {
	const dialog = (onlyThese: boolean, count: number) =>
		dialogContent({
			kind: "status",
			input: speciesFilterResetInput("r1"),
			label: onlyThese ? "Only these" : "Always detect",
			count,
			onlyThese,
		});
	assert.equal(dialog(true, 1).title, "Save only this species?");
	assert.equal(dialog(true, 3).title, "Save only these 3 species?");
	assert.match(dialog(true, 1).description, /stops saving every other species/);
	assert.doesNotMatch(dialog(false, 1).description, /stops saving/);
});
