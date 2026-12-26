import assert from "node:assert/strict";
import { test } from "node:test";

import { renderToStaticMarkup } from "react-dom/server";

import { SpeciesSelectionBar } from "~/components/species-filter/species-filter-page.tsx";
import {
	outcomePresentation,
	SpeciesFilterTable,
	type SpeciesFilterViewRow,
} from "~/components/species-filter/species-filter-table.tsx";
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
		"Only these",
		"Always detect",
		"Never detect",
	]) {
		assert.match(select, new RegExp(`>${label}</option>`));
	}
});

function viewRow(
	overrides: Partial<SpeciesFilterViewRow> = {},
): SpeciesFilterViewRow {
	return {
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
		group: "birds",
		week: "allowed",
		status: "automatic",
		outcome: { kind: "recorded", group: "birds" },
		thisWeek: { label: "Recorded", className: "tone-recorded" },
		...overrides,
	};
}

function tableWith(rows: SpeciesFilterViewRow[]) {
	return renderToStaticMarkup(
		<SpeciesFilterTable
			rows={rows}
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
}

test("rows carry no links", () => {
	const body = tableWith([viewRow()]).match(/<tbody[\s\S]*<\/tbody>/)?.[0];
	assert.ok(body);
	assert.match(body, /Hairy Woodpecker/);
	assert.doesNotMatch(body, /<a\s/);
});

test("a row shows its This week pill before its Exception", () => {
	const table = tableWith([
		viewRow({
			thisWeek: { label: "Not around here this week", className: "tone-away" },
		}),
	]);
	const header = table.match(/<thead[\s\S]*<\/thead>/)?.[0] ?? "";
	assert.ok(header.indexOf("This week") < header.indexOf(">Exception<"));
	assert.doesNotMatch(header, />Status</);
	const body = table.match(/<tbody[\s\S]*<\/tbody>/)?.[0] ?? "";
	assert.match(body, /tone-away[^"]*">Not around here this week</);
	assert.ok(
		body.indexOf("Not around here this week") < body.indexOf(">Automatic<"),
	);
});

test("the loading table keeps a This week pill in every row", () => {
	const loading = renderToStaticMarkup(
		<SpeciesFilterTable
			rows={null}
			page={1}
			pageCount={3}
			selected={new Set()}
			sort="species"
			direction="asc"
			onSortChange={() => {}}
			onSelectedChange={() => {}}
			onPageChange={() => {}}
		/>,
	);
	assert.equal(loading.match(/>Not around here this week</g)?.length, 100);
	assert.equal(loading.match(/>Automatic</g)?.length, 100);
});

test("This week pills name the outcome and its reason", () => {
	const label = (key: string) =>
		({
			birds: "Birds",
			wild_mammals: "Wild mammals",
			domestic: "Domestic mammals",
		})[key] ?? null;
	const text = (outcome: SpeciesFilterViewRow["outcome"]) =>
		outcomePresentation(outcome, label).label;
	assert.equal(text({ kind: "recorded", group: "birds" }), "Saved");
	assert.equal(text({ kind: "recorded", group: null }), "Saved");
	assert.equal(
		text({ kind: "recorded", group: "wild_mammals" }),
		"Saved · Wild mammals",
	);
	assert.equal(
		text({ kind: "group-off", group: "domestic" }),
		"Off · Domestic mammals",
	);
	assert.equal(text({ kind: "away" }), "Not around here this week");
	assert.equal(text({ kind: "rare", minimum: 0.85 }), "Rare here · needs 85%");
	assert.equal(text({ kind: "always" }), "Always");
	assert.equal(text({ kind: "never" }), "Never");
	assert.equal(text({ kind: "not-on-list" }), "Not on your list");
	const tone = (outcome: SpeciesFilterViewRow["outcome"]) =>
		outcomePresentation(outcome, label).className;
	assert.match(tone({ kind: "recorded", group: null }), /var\(--moss\)/);
	assert.match(tone({ kind: "never" }), /var\(--clay\)/);
	assert.match(tone({ kind: "always" }), /var\(--sand\)_32%/);
	assert.match(tone({ kind: "rare", minimum: 0.85 }), /var\(--sand\)_18%/);
	assert.match(tone({ kind: "away" }), /outline-dashed/);
});

const GROUPS: SpeciesGroupState[] = [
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
	...[
		"wild_mammals",
		"domestic",
		"human_nature",
		"insects",
		"frogs_toads",
		"reptiles",
		"fish",
	].map((key, index) => ({
		key,
		label: `Group ${key}`,
		description: "Some sounds.",
		recommended: false,
		default: index === 0,
		enabled: index === 0,
		species: 10 + index,
		unit: "species" as const,
	})),
];

test("the groups fill the left column first, then the right, Birds at the top", () => {
	const section = renderToStaticMarkup(
		<SpeciesGroupsCard groups={GROUPS} onToggle={() => {}} />,
	);
	const lists = section.match(/<ul[\s\S]*?<\/ul>/g) ?? [];
	assert.equal(lists.length, 2);
	assert.match(lists[0] ?? "", /9,788<\/span> species/);
	assert.deepEqual(
		lists.map((list) => list.match(/>(Birds|Group \w+)</g)),
		[
			[
				">Birds<",
				">Group wild_mammals<",
				">Group domestic<",
				">Group human_nature<",
			],
			[
				">Group insects<",
				">Group frogs_toads<",
				">Group reptiles<",
				">Group fish<",
			],
		],
	);
	assert.ok(section.indexOf("Species groups") < section.indexOf("Birds"));
	assert.doesNotMatch(section, /What kinds of sound to keep|<h2/);
	assert.doesNotMatch(section, /Recommended/);
});

test("a group's switch shows its state and Off is drawn in red", () => {
	const section = renderToStaticMarkup(
		<SpeciesGroupsCard groups={GROUPS} onToggle={() => {}} />,
	);
	const rows = section.match(/<li[\s\S]*?<\/li>/g) ?? [];
	assert.equal(rows.length, 8);
	assert.match(rows[0] ?? "", /aria-checked="true"[^>]*>On</);
	assert.match(rows[2] ?? "", /aria-checked="true"[^>]*>Off</);
	assert.match(section, /data-\[state=on\]:text-destructive/);
});

test("without Birds every group goes in the two columns", () => {
	const section = renderToStaticMarkup(
		<SpeciesGroupsCard groups={GROUPS.slice(1)} onToggle={() => {}} />,
	);
	assert.equal(section.match(/<ul/g)?.length, 2);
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
	assert.match(loading, /Species groups/);
	assert.equal(loading.match(/<li/g)?.length, 8);
});

test("a mammal without a picture shows a paw, not a bird", () => {
	const html = tableWith([viewRow({ sciName: "Castor canadensis" })]);
	assert.match(html, /lucide-paw-print/);
	assert.doesNotMatch(html, /lucide-bird/);
});
