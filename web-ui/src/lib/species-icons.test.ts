import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { Bird, PawPrint } from "lucide-react";

import { groupIcon, speciesIcon } from "~/lib/species-icons.ts";

const { groups } = JSON.parse(
	readFileSync(
		new URL("../../../station/model/species_groups.json", import.meta.url),
		"utf8",
	),
) as { groups: { key: string; species: string[] }[] };

test("every species shows its group's icon", () => {
	assert.ok(groups.length > 0);
	for (const group of groups) {
		for (const sciName of group.species) {
			assert.equal(speciesIcon(sciName), groupIcon(group.key), sciName);
		}
	}
});

test("wild and domestic mammals share the paw", () => {
	assert.equal(speciesIcon("Castor canadensis"), PawPrint);
	assert.equal(speciesIcon("Felis catus"), PawPrint);
});

test("an unknown name shows a bird", () => {
	assert.equal(speciesIcon("Unknown species"), Bird);
});
