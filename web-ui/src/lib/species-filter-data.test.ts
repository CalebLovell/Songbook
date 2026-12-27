import assert from "node:assert/strict";
import test from "node:test";
import {
	enabledGroupsWith,
	exceptionFor,
	normalizeSpeciesFilterSave,
	type SpeciesOutcomeContext,
	type SpeciesOutcomeInput,
	speciesFilterResetInput,
	speciesFilterSaveSchema,
	speciesOutcome,
	withException,
} from "./species-filter-data.ts";

test("reset input clears managed lists and returns groups to their defaults", () => {
	assert.deepEqual(speciesFilterResetInput("revision-42"), {
		revision: "revision-42",
		excluded: [],
		whitelisted: [],
		groups: null,
		locationFilter: true,
		rareSpeciesCheck: true,
	});
});

test("switching one group keeps the others and the groups' order", () => {
	const groups = [
		{ key: "backyard", enabled: true },
		{ key: "mammals", enabled: false },
		{ key: "insects", enabled: true },
	];
	assert.deepEqual(enabledGroupsWith(groups, "mammals", true), [
		"backyard",
		"mammals",
		"insects",
	]);
	assert.deepEqual(enabledGroupsWith(groups, "backyard", false), ["insects"]);
});

test("save schema takes group keys, null for defaults, or nothing", () => {
	const base = {
		revision: "revision-42",
		excluded: [],
		whitelisted: [],
	};
	assert.equal(speciesFilterSaveSchema.parse(base).groups, undefined);
	assert.equal(
		speciesFilterSaveSchema.parse({ ...base, groups: null }).groups,
		null,
	);
	assert.deepEqual(
		speciesFilterSaveSchema.parse({ ...base, groups: ["reptiles"] }).groups,
		["reptiles"],
	);
	for (const bad of ["Backyard", "", "back yard", "x".repeat(65)]) {
		assert.equal(
			speciesFilterSaveSchema.safeParse({ ...base, groups: [bad] }).success,
			false,
		);
	}
	assert.deepEqual(
		normalizeSpeciesFilterSave({
			...base,
			groups: [" insects", "insects", "backyard"],
		}).groups,
		["insects", "backyard"],
	);
});

test("an exception moves a species between the lists without mutating the save", () => {
	const current = {
		revision: "revision-42",
		excluded: ["Sciurus carolinensis"],
		whitelisted: ["Procyon lotor"],
	};
	assert.deepEqual(withException(current, "Sciurus carolinensis", "always"), {
		revision: "revision-42",
		excluded: [],
		whitelisted: ["Procyon lotor", "Sciurus carolinensis"],
	});
	assert.deepEqual(withException(current, "Procyon lotor", null), {
		revision: "revision-42",
		excluded: ["Sciurus carolinensis"],
		whitelisted: [],
	});
	assert.deepEqual(current.excluded, ["Sciurus carolinensis"]);
});

test("Never wins when a species is on both lists", () => {
	assert.equal(exceptionFor({ excluded: true, whitelisted: true }), "never");
	assert.equal(exceptionFor({ excluded: false, whitelisted: true }), "always");
	assert.equal(exceptionFor({ excluded: false, whitelisted: false }), null);
});

test("save schema accepts the model's one-word non-bird labels", () => {
	const input = {
		revision: "abc",
		excluded: ["Engine", "Siren"],
		whitelisted: ["Dog"],
	};
	assert.equal(speciesFilterSaveSchema.safeParse(input).success, true);
	assert.deepEqual(withException(input, "Dog", "never").excluded, [
		"Engine",
		"Siren",
		"Dog",
	]);
});

test("save normalization trims, stably deduplicates, and preserves list order", () => {
	assert.deepEqual(
		normalizeSpeciesFilterSave({
			revision: "abc",
			excluded: [" Canis latrans ", "Sciurus carolinensis", "Canis latrans"],
			whitelisted: [" Procyon lotor ", "Procyon lotor"],
		}),
		{
			revision: "abc",
			excluded: ["Canis latrans", "Sciurus carolinensis"],
			whitelisted: ["Procyon lotor"],
		},
	);
});

test("save schema rejects invalid scientific names, oversized lists, and extra keys", () => {
	const base = {
		revision: "abc",
		excluded: ["Canis latrans"],
		whitelisted: [],
	};
	assert.equal(speciesFilterSaveSchema.safeParse(base).success, true);
	for (const invalid of ["Canis_latrans", "Canis\nlatrans", "Canis  latrans"]) {
		assert.equal(
			speciesFilterSaveSchema.safeParse({ ...base, excluded: [invalid] })
				.success,
			false,
		);
	}
	assert.equal(
		speciesFilterSaveSchema.safeParse({
			...base,
			excluded: Array.from({ length: 7_001 }, () => "Canis latrans"),
		}).success,
		false,
	);
	assert.equal(
		speciesFilterSaveSchema.safeParse({ ...base, filesystemPath: "C:/" })
			.success,
		false,
	);
});

test("save schema takes the Location and Rare species check switches, or leaves them out", () => {
	const base = {
		revision: "revision-42",
		excluded: [],
		whitelisted: [],
	};
	assert.equal(speciesFilterSaveSchema.parse(base).locationFilter, undefined);
	const switched = normalizeSpeciesFilterSave({
		...base,
		locationFilter: false,
		rareSpeciesCheck: true,
	});
	assert.equal(switched.locationFilter, false);
	assert.equal(switched.rareSpeciesCheck, true);
	assert.equal(
		speciesFilterSaveSchema.safeParse({ ...base, locationFilter: "0" }).success,
		false,
	);
});

const SPECIES: SpeciesOutcomeInput = {
	excluded: false,
	whitelisted: false,
	group: "birds",
	week: "allowed",
};
const CONTEXT: SpeciesOutcomeContext = {
	groupsOff: new Set(),
	locationFilter: true,
	rareSpeciesCheck: true,
	rareMinimum: 0.85,
	weekState: "ready",
};
const kind = (
	species: Partial<SpeciesOutcomeInput>,
	context: Partial<SpeciesOutcomeContext> = {},
) => speciesOutcome({ ...SPECIES, ...species }, { ...CONTEXT, ...context });

test("a species that passes every check is recorded, with its group", () => {
	assert.deepEqual(kind({}), { kind: "recorded", group: "birds" });
	assert.deepEqual(kind({ group: "wild_mammals" }), {
		kind: "recorded",
		group: "wild_mammals",
	});
});

test("the checks run in the station's order", () => {
	// (a) Never beats Always and everything after it.
	assert.equal(kind({ excluded: true, whitelisted: true }).kind, "never");
	assert.equal(kind({ excluded: true, week: "away" }).kind, "never");
	// (b) A switched-off group drops the species before the location is asked.
	assert.deepEqual(
		kind(
			{ group: "domestic", week: "away" },
			{ groupsOff: new Set(["domestic"]) },
		),
		{ kind: "group-off", group: "domestic" },
	);
	// (c) Not around here, then (d) rare here.
	assert.equal(kind({ week: "away" }).kind, "away");
	assert.deepEqual(kind({ week: "rare" }), { kind: "rare", minimum: 0.85 });
});

test("Always beats the groups, the location and the rare check", () => {
	const always = { whitelisted: true, group: "domestic" };
	const off = { groupsOff: new Set(["domestic"]) };
	assert.equal(kind({ ...always, week: "away" }, off).kind, "always");
	assert.equal(kind({ ...always, week: "rare" }).kind, "always");
});

test("switching Location or the rare check off lets those species through", () => {
	assert.equal(
		kind({ week: "away" }, { locationFilter: false }).kind,
		"recorded",
	);
	assert.equal(
		kind({ week: "rare" }, { rareSpeciesCheck: false }).kind,
		"recorded",
	);
	// Like the station, the rare check needs the location's lists.
	assert.equal(
		kind({ week: "rare" }, { locationFilter: false }).kind,
		"recorded",
	);
});

test("an unknown location filters nothing; unready lists leave the outcome unknown", () => {
	assert.equal(kind({ week: null }, { weekState: "unknown" }).kind, "recorded");
	assert.equal(kind({ week: null }, { weekState: "pending" }).kind, "unknown");
	assert.equal(
		kind({ week: null }, { weekState: "pending", locationFilter: false }).kind,
		"recorded",
	);
	assert.equal(
		kind({ excluded: true, week: null }, { weekState: "pending" }).kind,
		"never",
	);
});
