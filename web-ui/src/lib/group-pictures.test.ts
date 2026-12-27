import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
	GROUP_ANIMALS,
	groupPictures,
	PICTURES_SHOWN,
} from "~/lib/group-pictures.ts";
import { isPainted } from "~/lib/illustrations.ts";

const { groups } = JSON.parse(
	readFileSync(
		new URL("../../../station/model/species_groups.json", import.meta.url),
		"utf8",
	),
) as { groups: { key: string; species: string[] }[] };

const rows = groups.flatMap((group) =>
	group.species.map((sciName) => ({ sciName, comName: sciName })),
);

test("every group shows its painted animals, in order", () => {
	const pictures = groupPictures(rows);
	for (const { key, species } of groups) {
		const animals = GROUP_ANIMALS[key] ?? [];
		assert.equal(animals.length, PICTURES_SHOWN, key);
		for (const sciName of animals) {
			assert.ok(species.includes(sciName), `${sciName} is in ${key}`);
			assert.ok(isPainted(sciName), `${sciName} is painted`);
		}
		assert.deepEqual(
			pictures.get(key)?.map((picture) => picture.sciName),
			animals,
		);
	}
});

test("an animal the station's model doesn't know is left out", () => {
	assert.deepEqual(groupPictures([]).get("birds"), []);
});
