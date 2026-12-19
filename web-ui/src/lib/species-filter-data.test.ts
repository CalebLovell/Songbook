import assert from "node:assert/strict";
import test from "node:test";
import {
	applySpeciesStatus,
	enabledGroupsWith,
	normalizeSpeciesFilterSave,
	overridesSummary,
	type SpeciesOutcomeContext,
	type SpeciesOutcomeInput,
	speciesFilterInputWithStatus,
	speciesFilterResetInput,
	speciesFilterSaveSchema,
	speciesMatchesShow,
	speciesOutcome,
	speciesStatusFor,
	unresolvedEntriesLeft,
} from "./species-filter-data.ts";

test("reset input clears managed lists and returns groups to their defaults", () => {
	assert.deepEqual(speciesFilterResetInput("revision-42"), {
		revision: "revision-42",
		custom: [],
		excluded: [],
		whitelisted: [],
		removeUnresolved: [],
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
		custom: [],
		excluded: [],
		whitelisted: [],
		removeUnresolved: [],
	};
	assert.equal(speciesFilterSaveSchema.parse(base).groups, undefined);
	assert.equal(
		speciesFilterSaveSchema.parse({ ...base, groups: null }).groups,
		null,
	);
	assert.deepEqual(
		speciesFilterSaveSchema.parse({ ...base, groups: ["other_animals"] })
			.groups,
		["other_animals"],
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

test("bulk status input proposes a save without mutating current lists", () => {
	const current = {
		revision: "revision-42",
		custom: ["Canis latrans"],
		excluded: ["Sciurus carolinensis"],
		whitelisted: ["Procyon lotor"],
		removeUnresolved: [],
	};
	assert.deepEqual(
		speciesFilterInputWithStatus(
			current,
			["Canis latrans", "Sciurus carolinensis"],
			"always",
		),
		{
			revision: "revision-42",
			custom: [],
			excluded: [],
			whitelisted: ["Procyon lotor", "Canis latrans", "Sciurus carolinensis"],
			removeUnresolved: [],
		},
	);
	assert.deepEqual(current, {
		revision: "revision-42",
		custom: ["Canis latrans"],
		excluded: ["Sciurus carolinensis"],
		whitelisted: ["Procyon lotor"],
		removeUnresolved: [],
	});
});

test("status resolution gives explicit policies precedence over list membership", () => {
	assert.equal(
		speciesStatusFor({ custom: true, excluded: true, whitelisted: true }),
		"never",
	);
	assert.equal(
		speciesStatusFor({ custom: true, excluded: false, whitelisted: true }),
		"always",
	);
	assert.equal(
		speciesStatusFor({ custom: true, excluded: false, whitelisted: false }),
		"custom",
	);
	assert.equal(
		speciesStatusFor({ custom: false, excluded: false, whitelisted: false }),
		"automatic",
	);
});

test("applying a status produces mutually exclusive list memberships", () => {
	assert.equal(applySpeciesStatus.length, 1);
	assert.deepEqual(applySpeciesStatus("automatic"), {
		custom: false,
		excluded: false,
		whitelisted: false,
	});
	assert.deepEqual(applySpeciesStatus("custom"), {
		custom: true,
		excluded: false,
		whitelisted: false,
	});
	assert.deepEqual(applySpeciesStatus("always"), {
		custom: false,
		excluded: false,
		whitelisted: true,
	});
	assert.deepEqual(applySpeciesStatus("never"), {
		custom: false,
		excluded: true,
		whitelisted: false,
	});
});

test("save schema accepts the model's one-word non-bird labels", () => {
	const input = {
		revision: "abc",
		custom: [],
		excluded: ["Engine", "Siren"],
		whitelisted: ["Dog"],
		removeUnresolved: [],
	};
	assert.equal(speciesFilterSaveSchema.safeParse(input).success, true);
	assert.deepEqual(
		speciesFilterInputWithStatus(input, ["Dog", "Gun"], "never").excluded,
		["Engine", "Siren", "Dog", "Gun"],
	);
});

test("save normalization trims, stably deduplicates, and preserves list order", () => {
	assert.deepEqual(
		normalizeSpeciesFilterSave({
			revision: "abc",
			custom: [" Canis latrans ", "Sciurus carolinensis", "Canis latrans"],
			excluded: [" Procyon lotor ", "Procyon lotor"],
			whitelisted: [],
			removeUnresolved: [
				{ list: "excluded", raw: " Old species_Name " },
				{ list: "excluded", raw: "Old species_Name" },
			],
		}),
		{
			revision: "abc",
			custom: ["Canis latrans", "Sciurus carolinensis"],
			excluded: ["Procyon lotor"],
			whitelisted: [],
			removeUnresolved: [{ list: "excluded", raw: "Old species_Name" }],
		},
	);
});

test("save schema rejects invalid scientific names, oversized lists, and extra keys", () => {
	const base = {
		revision: "abc",
		custom: ["Canis latrans"],
		excluded: [],
		whitelisted: [],
		removeUnresolved: [],
	};
	assert.equal(speciesFilterSaveSchema.safeParse(base).success, true);
	for (const invalid of ["Canis_latrans", "Canis\nlatrans", "Canis  latrans"]) {
		assert.equal(
			speciesFilterSaveSchema.safeParse({ ...base, custom: [invalid] }).success,
			false,
		);
	}
	assert.equal(
		speciesFilterSaveSchema.safeParse({
			...base,
			custom: Array.from({ length: 7_001 }, () => "Canis latrans"),
		}).success,
		false,
	);
	assert.equal(
		speciesFilterSaveSchema.safeParse({ ...base, filesystemPath: "C:/" })
			.success,
		false,
	);
});

test("a removed unresolved entry counts once, before and after the list refreshes", () => {
	const removed = [{ list: "custom" as const, raw: "Gone" }];
	const left = [
		{ list: "custom", raw: "Kept" },
		{ list: "excluded", raw: "Gone" },
	];
	const refreshed = { custom: ["Kept"], excluded: ["Gone"], whitelisted: [] };
	const beforeRefresh = { ...refreshed, custom: ["Gone", "Kept"] };
	assert.deepEqual(unresolvedEntriesLeft(beforeRefresh, removed), left);
	assert.deepEqual(unresolvedEntriesLeft(refreshed, removed), left);
});

test("save schema takes the Location and Rare species check switches, or leaves them out", () => {
	const base = {
		revision: "revision-42",
		custom: [],
		excluded: [],
		whitelisted: [],
		removeUnresolved: [],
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
	custom: false,
	excluded: false,
	whitelisted: false,
	customMode: false,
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
	// (a) Custom mode drops everything off the include list, Never or not.
	assert.equal(kind({ customMode: true, excluded: true }).kind, "not-on-list");
	assert.equal(kind({ customMode: true, week: "away" }).kind, "not-on-list");
	// (b) Never beats the include list.
	assert.equal(
		kind({ customMode: true, custom: true, excluded: true }).kind,
		"never",
	);
	assert.equal(kind({ excluded: true, week: "away" }).kind, "never");
	// (c) A switched-off group drops the species before the location is asked.
	assert.deepEqual(
		kind(
			{ group: "domestic", week: "away" },
			{ groupsOff: new Set(["domestic"]) },
		),
		{ kind: "group-off", group: "domestic" },
	);
	// (d) Not around here, then (e) rare here.
	assert.equal(kind({ week: "away" }).kind, "away");
	assert.deepEqual(kind({ week: "rare" }), { kind: "rare", minimum: 0.85 });
});

test("Always beats the groups, the location and the rare check", () => {
	const always = { whitelisted: true, group: "domestic" };
	const off = { groupsOff: new Set(["domestic"]) };
	assert.equal(kind({ ...always, week: "away" }, off).kind, "always");
	assert.equal(kind({ ...always, week: "rare" }).kind, "always");
	// In Custom mode Always is on the include list too.
	assert.equal(kind({ ...always, customMode: true }).kind, "always");
});

test("a Custom species passes a switched-off group but not the location", () => {
	const custom = {
		custom: true,
		customMode: true,
		group: "insects",
	};
	const off = { groupsOff: new Set(["insects"]) };
	assert.deepEqual(kind(custom, off), { kind: "recorded", group: "insects" });
	assert.equal(kind({ ...custom, week: "away" }, off).kind, "away");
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

test("Show splits outcomes into recorded and not, and overrides by status", () => {
	const recorded = kind({});
	const rare = kind({ week: "rare" });
	const away = kind({ week: "away" });
	const never = kind({ excluded: true });
	assert.ok(speciesMatchesShow(recorded, "automatic", "recorded"));
	assert.ok(speciesMatchesShow(rare, "automatic", "recorded"));
	assert.ok(!speciesMatchesShow(away, "automatic", "recorded"));
	assert.ok(speciesMatchesShow(away, "automatic", "not-recorded"));
	assert.ok(speciesMatchesShow(never, "never", "not-recorded"));
	assert.ok(!speciesMatchesShow(rare, "automatic", "not-recorded"));
	assert.ok(speciesMatchesShow(never, "never", "overrides"));
	assert.ok(speciesMatchesShow(recorded, "custom", "overrides"));
	assert.ok(!speciesMatchesShow(recorded, "automatic", "overrides"));
	assert.ok(speciesMatchesShow(away, "automatic", "all"));
});

test("the overrides readout counts each kind", () => {
	assert.equal(overridesSummary(["automatic", "automatic"]), "None yet.");
	assert.equal(
		overridesSummary(["always", "never", "automatic", "always"]),
		"You have 3: 2 always, 1 never.",
	);
	assert.equal(
		overridesSummary(["custom", "never"]),
		"You have 2: 1 never, 1 custom.",
	);
});
