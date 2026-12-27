import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
	GROUP_KINDS,
	groupPictures,
	PICTURES_SHOWN,
} from "~/lib/group-pictures.ts";

const { groups } = JSON.parse(
	readFileSync(
		new URL("../../../station/model/species_groups.json", import.meta.url),
		"utf8",
	),
) as { groups: { key: string; description: string; species: string[] }[] };

/** Every species the model knows, with the given ones heard that many times. */
function rows(heard: Record<string, number> = {}) {
	return groups.flatMap((group) =>
		group.species.map((sciName) => ({
			sciName,
			comName: sciName,
			group: group.key,
			history: { detections: heard[sciName] ?? 0 },
		})),
	);
}

function shown(group: string, heard?: Record<string, number>) {
	return groupPictures(rows(heard))
		.get(group)
		?.map((picture) => picture.sciName);
}

test("the pictures follow the first words of the group's description", () => {
	for (const [key, kinds] of Object.entries(GROUP_KINDS)) {
		const group = groups.find((candidate) => candidate.key === key);
		const words = group?.description.toLowerCase().split(", ");
		assert.deepEqual(
			kinds.map((kind) => kind.word),
			words?.slice(0, PICTURES_SHOWN),
		);
	}
});

test("a station that has heard nothing shows the usual animals", () => {
	for (const [key, kinds] of Object.entries(GROUP_KINDS)) {
		assert.deepEqual(
			shown(key),
			kinds.map((kind) => kind.usual),
		);
	}
});

test("each kind shows the one heard most, however common another kind is", () => {
	assert.deepEqual(
		shown("birds", {
			"Spinus tristis": 900,
			"Haemorhous mexicanus": 800,
			"Corvus brachyrhynchos": 5000,
			"Strix varia": 3,
			"Dryobates pubescens": 40,
		}),
		["Spinus tristis", "Strix varia", "Dryobates pubescens"],
	);
});

test("a wolf never stands in for a coyote", () => {
	assert.deepEqual(shown("wild_mammals", { "Canis lupus": 50 }), [
		"Sciurus carolinensis",
		"Tamias striatus",
		"Canis latrans",
	]);
});
