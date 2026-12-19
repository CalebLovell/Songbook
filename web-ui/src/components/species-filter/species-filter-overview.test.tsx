import assert from "node:assert/strict";
import { test } from "node:test";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";

import {
	CheckCard,
	locationDescription,
	OverridesCard,
	type OverviewData,
	rareDescription,
} from "~/components/species-filter/species-filter-overview.tsx";
import { SpeciesFilterPage } from "~/components/species-filter/species-filter-page.tsx";
import type { SpeciesFilterPageData } from "~/lib/species-filter-data.ts";
import { speciesFilterWorkspaceSearchSchema } from "~/lib/species-filter-workspace.ts";

const READY: OverviewData = {
	locationFilter: true,
	rareSpeciesCheck: false,
	rareMinimum: 0.85,
	modelSpecies: 11_724,
	week: { state: "ready", week: 3, possible: 272, rare: 92 },
	groups: [
		{
			key: "birds",
			label: "Birds",
			description: "Every bird the model knows.",
			recommended: false,
			default: true,
			enabled: true,
			species: 9788,
			unit: "species",
		},
	],
	overrides: "You have 3: 2 always, 1 never.",
};

function check(check: "location" | "rare", data: OverviewData | null) {
	return renderToStaticMarkup(
		<CheckCard check={check} data={data} onCheck={() => {}} />,
	);
}

function overridesCard(summary: string | null) {
	return renderToStaticMarkup(
		<OverridesCard
			summary={summary}
			onImport={() => {}}
			onExport={() => {}}
			onReset={() => {}}
		/>,
	);
}

test("Location and Rare species check each get a card with one switch row", () => {
	const location = check("location", READY);
	const rare = check("rare", READY);
	assert.match(location, /data-check="location"/);
	assert.match(location, /aria-checked="true"[^>]*>On</);
	assert.match(rare, /aria-checked="true"[^>]*>Off</);
	assert.match(location, /this week, 272 of the 11,724 the model knows/);
	assert.match(rare, /this week, 92 species/);
	assert.doesNotMatch(location + rare, /Recommended|Check \d/);
});

test("the overrides card counts them and offers the list tools", () => {
	const html = overridesCard("You have 3: 2 always, 1 never.");
	assert.match(html, /You have 3: 2 always, 1 never\./);
	for (const label of ["Import lists", "Export lists", "Reset everything"]) {
		assert.match(html, new RegExp(`aria-label="${label}"`));
	}
	assert.doesNotMatch(html, /Edit overrides/);
});

test("an unknown or unready location is said plainly instead of numbers", () => {
	const unknown = { ...READY, week: { state: "unknown" as const } };
	assert.match(locationDescription(unknown), /location isn't set/);
	assert.doesNotMatch(locationDescription(unknown), /\d/);
	assert.match(rareDescription(unknown), /location isn't set/);
	const pending = { ...READY, week: { state: "pending" as const } };
	assert.match(locationDescription(pending), /aren't worked out yet/);
	assert.match(rareDescription(pending), /aren't worked out yet/);
	assert.match(
		rareDescription({ ...READY, locationFilter: false }),
		/only while Location is on/,
	);
});

test("a loading check card keeps its switch inside a shell", () => {
	const html = check("location", null);
	assert.match(html, /aria-busy="true"/);
	assert.equal(html.match(/role="radiogroup"/g)?.length, 1);
	assert.equal(html.match(/class="invisible inline-flex"/g)?.length, 1);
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
	rareMinimum: 0.85,
	modelSpecies: 3,
	week: { state: "ready", week: 48, possible: 3, rare: 1 },
};

function page(url: string, data: SpeciesFilterPageData | null = PAGE) {
	const search = speciesFilterWorkspaceSearchSchema.parse(
		Object.fromEntries(new URLSearchParams(url)),
	);
	return renderToStaticMarkup(
		<QueryClientProvider client={new QueryClient()}>
			<SpeciesFilterPage
				initialData={data ?? undefined}
				search={search}
				onSearchChange={() => {}}
			/>
		</QueryClientProvider>,
	);
}

test("the page opens on the Location tab, with the four tabs in check order", () => {
	const html = page("");
	assert.match(html, /aria-checked="true"[^>]*aria-label="Location"/);
	const tabs = [
		"Location",
		"Rare species check",
		"Species groups",
		"Species overrides",
	].map((label) => html.indexOf(`aria-label="${label}"`));
	assert.ok(tabs.every((index) => index > 0));
	assert.deepEqual(
		[...tabs].sort((a, b) => a - b),
		tabs,
	);
	assert.match(html, /data-check="location"/);
	assert.doesNotMatch(html, /Search…/);
	assert.doesNotMatch(html, /Installed species/);
});

test("each check has its own tab", () => {
	assert.match(page("tab=rare"), /data-check="rare"/);
	const groups = page("tab=groups");
	assert.match(groups, /data-group="birds"/);
	assert.doesNotMatch(groups, /data-check=/);
});

test("the Species overrides tab shows search, sort, Show and the table with its legend", () => {
	const html = page("tab=species");
	assert.match(html, /aria-checked="true"[^>]*aria-label="Species overrides"/);
	assert.match(html, /You have 1: 1 never\./);
	assert.match(html, /Search…/);
	assert.match(html, /aria-label="Show species"/);
	assert.match(html, /This week:/);
	assert.match(html, /aria-label="Installed species"/);
	assert.match(html, />Never</);
	assert.match(html, />Rare here · needs 85%</);
	assert.match(html, />Off · Domestic mammals</);
});

test("Show narrows the table to that outcome", () => {
	const recorded = page("tab=species&show=recorded");
	assert.match(recorded, /Pine Warbler/);
	assert.doesNotMatch(recorded, /Dickcissel/);
	assert.doesNotMatch(recorded, />Dog</);
	const dropped = page("tab=species&show=not-recorded");
	assert.match(dropped, /Dickcissel/);
	assert.match(dropped, />Dog</);
	assert.doesNotMatch(dropped, /Pine Warbler/);
	const overrides = page("tab=species&show=overrides");
	assert.match(overrides, /Dickcissel/);
	assert.doesNotMatch(overrides, /Pine Warbler/);
});

test("the loading page keeps the tabs and the tab's card", () => {
	const html = page("", null);
	assert.match(html, /aria-label="Species overrides"/);
	assert.equal(html.match(/<section aria-busy="true"/g)?.length, 1);
});
