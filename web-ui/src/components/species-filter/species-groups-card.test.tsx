import assert from "node:assert/strict";
import { test } from "node:test";

import { renderToStaticMarkup } from "react-dom/server";

import { SpeciesGroupsCard } from "~/components/species-filter/species-groups-card.tsx";
import type { SpeciesGroupState } from "~/lib/species-filter-data.ts";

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
	assert.match(section, /<h2[^>]*>Groups</);
	assert.doesNotMatch(section, /Recommended/);
});

test("a group is kept or ignored, and Ignore is drawn in red", () => {
	const section = renderToStaticMarkup(
		<SpeciesGroupsCard groups={GROUPS} onToggle={() => {}} />,
	);
	const rows = section.match(/<li[\s\S]*?<\/li>/g) ?? [];
	assert.equal(rows.length, 8);
	assert.match(rows[0] ?? "", /aria-checked="true"[^>]*>Keep</);
	assert.match(rows[2] ?? "", /aria-checked="true"[^>]*>Ignore</);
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
