import assert from "node:assert/strict";
import { test } from "node:test";

import { renderToStaticMarkup } from "react-dom/server";

import { SpeciesSelectionBar } from "~/components/species-filter/species-filter-page.tsx";
import { SpeciesFilterTable } from "~/components/species-filter/species-filter-table.tsx";
import { SpeciesGroupsCard } from "~/components/species-filter/species-groups-card.tsx";
import type { SpeciesGroupState } from "~/lib/species-filter-data.ts";

const html = renderToStaticMarkup(
	<SpeciesFilterTable
		rows={[]}
		page={1}
		pageCount={3}
		selected={new Set()}
		sort="species"
		direction="asc"
		onSortChange={() => {}}
		onSelectedChange={() => {}}
		onPageChange={() => {}}
		actions={<fieldset aria-label="Selected species" />}
	/>,
);

const bar = renderToStaticMarkup(
	<SpeciesSelectionBar count={2} onClear={() => {}} onStatus={() => {}} />,
);

test("the footer runs range, selection actions, then stepper", () => {
	const range = html.indexOf("1–0");
	const actions = html.indexOf('aria-label="Selected species"');
	const stepper = html.indexOf('aria-label="Species pages"');
	assert.ok(range >= 0 && actions >= 0 && stepper >= 0);
	assert.ok(range < actions);
	assert.ok(actions < stepper);
});

test("the footer stays on one line", () => {
	const footer = html.match(/<div class="([^"]*border-t[^"]*)"/)?.[1];
	assert.ok(footer);
	assert.doesNotMatch(footer, /flex-wrap/);
});

test("the selection actions stand no taller than the stepper", () => {
	assert.match(bar, /<fieldset[^>]*class="[^"]*\bh-8\s/);
});

test("a narrow card offers every status through one select", () => {
	const select = bar.match(/<select[\s\S]*<\/select>/)?.[0] ?? "";
	for (const label of [
		"Automatic",
		"Custom",
		"Always detect",
		"Never detect",
	]) {
		assert.match(select, new RegExp(`>${label}</option>`));
	}
});

test("rows carry no links", () => {
	const withRow = renderToStaticMarkup(
		<SpeciesFilterTable
			rows={[
				{
					sciName: "Dryobates villosus",
					comName: "Hairy Woodpecker",
					custom: false,
					excluded: false,
					whitelisted: false,
					history: {
						detections: 2,
						maxConfidence: 0.71,
						lastSeen: null,
						recordings: 2,
					},
					status: "automatic",
				},
			]}
			page={1}
			pageCount={1}
			selected={new Set()}
			sort="species"
			direction="asc"
			onSortChange={() => {}}
			onSelectedChange={() => {}}
			onPageChange={() => {}}
		/>,
	);
	const body = withRow.match(/<tbody[\s\S]*<\/tbody>/)?.[0];
	assert.ok(body);
	assert.match(body, /Hairy Woodpecker/);
	assert.doesNotMatch(body, /<a\s/);
});

const GROUPS: SpeciesGroupState[] = [
	{
		key: "backyard",
		label: "Backyard animals",
		description: "Squirrels, chipmunks, coyotes, wolves and deer.",
		recommended: true,
		default: true,
		enabled: true,
		species: 82,
	},
	{
		key: "insects",
		label: "Insects",
		description: "Crickets, katydids, cicadas and bees.",
		recommended: false,
		default: true,
		enabled: false,
		species: 803,
	},
];

test("the groups section lists Backyard animals first, marked Recommended", () => {
	const section = renderToStaticMarkup(
		<SpeciesGroupsCard groups={GROUPS} onToggle={() => {}} />,
	);
	const rows = section.match(/<li[\s\S]*?<\/li>/g) ?? [];
	assert.equal(rows.length, 2);
	assert.match(rows[0] ?? "", /Backyard animals/);
	assert.match(rows[0] ?? "", />Recommended</);
	assert.doesNotMatch(rows[1] ?? "", /Recommended/);
	assert.match(section, /own status/);
	assert.match(rows[0] ?? "", /aria-checked="true"[^>]*>On</);
	assert.match(rows[1] ?? "", /aria-checked="true"[^>]*>Off</);
	assert.match(rows[1] ?? "", /803<\/span> species/);
	assert.doesNotMatch(section, /heard/);
});

test("the groups fill the left column first and Off is drawn in red", () => {
	const six = ["a", "b", "c", "d", "e", "f"].map((key) => ({
		...(GROUPS[1] as SpeciesGroupState),
		key,
		label: `Group ${key}`,
	}));
	const section = renderToStaticMarkup(
		<SpeciesGroupsCard groups={six} onToggle={() => {}} />,
	);
	const columns = section.match(/<ul[\s\S]*?<\/ul>/g) ?? [];
	assert.equal(columns.length, 2);
	assert.deepEqual(
		columns.map((column) => column.match(/Group \w/g)),
		[
			["Group a", "Group b", "Group c"],
			["Group d", "Group e", "Group f"],
		],
	);
	assert.match(section, /data-\[state=on\]:text-destructive/);
});

test("the groups section is left out without groups and keeps its rows while loading", () => {
	assert.equal(
		renderToStaticMarkup(<SpeciesGroupsCard groups={[]} onToggle={() => {}} />),
		"",
	);
	const loading = renderToStaticMarkup(
		<SpeciesGroupsCard groups={null} onToggle={() => {}} />,
	);
	assert.match(loading, /aria-busy="true"/);
	assert.equal(loading.match(/<li/g)?.length, 6);
});
