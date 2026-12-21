import assert from "node:assert/strict";
import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
	cachedFileRead,
	type LocationWeeks,
	type ModelSpecies,
	modelSpeciesCount,
	parseGeomodelIds,
	parseLocationWeeks,
	parseModelLabels,
	week48,
	weekSummary,
	yearCounts,
} from "./location-weeks.server.ts";

test("weeks follow BirdNET's 48-week year, the fourth week running to the month's end", () => {
	assert.equal(week48("2026-01-01"), 1);
	assert.equal(week48("2026-01-07"), 1);
	assert.equal(week48("2026-01-08"), 2);
	assert.equal(week48("2026-01-22"), 4);
	assert.equal(week48("2026-01-31"), 4);
	assert.equal(week48("2026-12-18"), 47);
	assert.equal(week48("2026-12-31"), 48);
});

test("the model's labels CSV is read by column name, quoted fields included", () => {
	const rows = parseModelLabels(
		[
			"﻿ix,birdnet_id,scientific_name,common_name,taxon_group,inat_id",
			"0,BN00001,Abeillia abeillei,Emerald-chinned Hummingbird,Aves,6028",
			'1,BN00002,Sus scrofa,"Wild Boar, Feral Pig",Mammalia,42134',
			"2,BN00003,Siren,Siren,Anthropogenic,",
			"",
		].join("\r\n"),
	);
	assert.deepEqual(rows, [
		{
			birdnetId: "BN00001",
			sciName: "Abeillia abeillei",
			comName: "Emerald-chinned Hummingbird",
			taxonGroup: "Aves",
		},
		{
			birdnetId: "BN00002",
			sciName: "Sus scrofa",
			comName: "Wild Boar, Feral Pig",
			taxonGroup: "Mammalia",
		},
		{
			birdnetId: "BN00003",
			sciName: "Siren",
			comName: "Siren",
			taxonGroup: "Anthropogenic",
		},
	]);
	assert.throws(() => parseModelLabels("ix,scientific_name\n0,X y\n"));
});

test("the shipped labels count every species but people", async () => {
	const read = cachedFileRead(parseModelLabels);
	const rows = await read(
		path.resolve("../station/model/BirdNET+_V3.0_Global_12K_Labels.csv"),
	);
	assert.ok(rows && rows.length > 10_000);
	assert.equal(modelSpeciesCount(rows), rows.length - 1);
});

test("geomodel ids are each line's first tab-separated field", () => {
	assert.deepEqual(
		[...parseGeomodelIds("BN1\tTurdus merula\tBlackbird\r\n\nBN2\tX y\tZ\n")],
		["BN1", "BN2"],
	);
});

const WEEKS_JSON = (overrides: Record<string, unknown> = {}) =>
	JSON.stringify({
		key: {
			lat: 42.5,
			lon: -71.25,
			threshold: 0.03,
			rare_below: 0.3,
			model: [
				[1, 2],
				[3, 4],
			],
		},
		weeks: Array.from({ length: 48 }, (_, index) =>
			index === 46 ? ["BN1", "BN2"] : ["BN1"],
		),
		likely: Array.from({ length: 48 }, () => ["BN1"]),
		...overrides,
	});

test("the saved week lists are read defensively", () => {
	const weeks = parseLocationWeeks(WEEKS_JSON());
	assert.ok(weeks);
	assert.equal(weeks.lat, 42.5);
	assert.equal(weeks.weeks.length, 48);
	assert.deepEqual([...(weeks.weeks[46] ?? [])], ["BN1", "BN2"]);
	assert.equal(parseLocationWeeks("{not json"), null);
	assert.equal(parseLocationWeeks(WEEKS_JSON({ weeks: [["BN1"]] })), null);
	assert.equal(parseLocationWeeks(WEEKS_JSON({ key: { lat: "x" } })), null);
	assert.equal(parseLocationWeeks("[]"), null);
});

const SPECIES: ModelSpecies[] = [
	{
		birdnetId: "BN1",
		sciName: "Turdus migratorius",
		comName: "American Robin",
		taxonGroup: "Aves",
	},
	{
		birdnetId: "BN2",
		sciName: "Setophaga pinus",
		comName: "Pine Warbler",
		taxonGroup: "Aves",
	},
	{
		birdnetId: "BN3",
		sciName: "Calypte anna",
		comName: "Anna's Hummingbird",
		taxonGroup: "Aves",
	},
	{
		birdnetId: "BN4",
		sciName: "Siren",
		comName: "Siren",
		taxonGroup: "Anthropogenic",
	},
	{
		birdnetId: "BN5",
		sciName: "Gryllus sp.",
		comName: "Cricket",
		taxonGroup: "Insecta",
	},
	{
		birdnetId: "BN6",
		sciName: "Homo sapiens",
		comName: "Human",
		taxonGroup: "Mammalia",
	},
];
const GEO_IDS = new Set(["BN1", "BN2", "BN3", "BN6"]);
const CONFIG = { latitude: 42.5, longitude: -71.25, threshold: 0.03 };

function weeks(): LocationWeeks {
	const parsed = parseLocationWeeks(WEEKS_JSON());
	assert.ok(parsed);
	return parsed;
}

test("a week sorts each species into allowed, rare here, or not around", () => {
	const summary = weekSummary({
		config: CONFIG,
		weeks: weeks(),
		species: SPECIES,
		geomodelIds: GEO_IDS,
		week: 47,
	});
	assert.ok(summary.week.state === "ready");
	const { year, changes, ...counts } = summary.week;
	assert.deepEqual(counts, {
		state: "ready",
		week: 47,
		possible: 3,
		rare: 1,
		latitude: 42.5,
		longitude: -71.25,
	});
	// Robin all year; Pine Warbler, rare here, only in week 47.
	assert.deepEqual(
		year.species,
		Array.from({ length: 48 }, (_, index) => (index === 46 ? 2 : 1)),
	);
	assert.deepEqual(
		year.rare,
		Array.from({ length: 48 }, (_, index) => (index === 46 ? 1 : 0)),
	);
	assert.deepEqual(changes, {
		arrived: ["Setophaga pinus"],
		gone: [],
		arriving: [],
		leaving: ["Setophaga pinus"],
	});
	assert.deepEqual(Object.fromEntries(summary.presence), {
		"Turdus migratorius": "allowed",
		"Setophaga pinus": "rare",
		"Calypte anna": "away",
		// A sound the geomodel doesn't score is allowed everywhere.
		Siren: "allowed",
		// An animal it doesn't score isn't.
		"Gryllus sp.": "away",
	});
	const other = weekSummary({
		config: CONFIG,
		weeks: weeks(),
		species: SPECIES,
		geomodelIds: GEO_IDS,
		week: 1,
	});
	assert.equal(other.presence.get("Setophaga pinus"), "away");
});

test("an unknown location filters nothing; lists for another place aren't ready", () => {
	const at = (config: typeof CONFIG, file: LocationWeeks | null = weeks()) =>
		weekSummary({
			config,
			weeks: file,
			species: SPECIES,
			geomodelIds: GEO_IDS,
			week: 47,
		});
	assert.deepEqual(at({ ...CONFIG, latitude: 0, longitude: 0 }).week, {
		state: "unknown",
	});
	for (const config of [
		{ ...CONFIG, latitude: 42.6 },
		{ ...CONFIG, longitude: -71 },
		{ ...CONFIG, threshold: 0.05 },
	]) {
		assert.deepEqual(at(config).week, { state: "pending" });
		assert.equal(at(config).presence.size, 0);
	}
	assert.deepEqual(at(CONFIG, null).week, { state: "pending" });
});

test("file reads are cached until the file changes, and a missing file is null", async () => {
	const directory = await mkdtemp(path.join(tmpdir(), "songbook-weeks-"));
	const file = path.join(directory, "location_weeks.json");
	let parses = 0;
	const read = cachedFileRead((text) => {
		parses += 1;
		return parseLocationWeeks(text);
	});
	assert.equal(await read(file), null);
	await writeFile(file, WEEKS_JSON(), "utf8");
	await utimes(file, 1_000, 1_000);
	assert.equal((await read(file))?.lat, 42.5);
	assert.equal((await read(file))?.lat, 42.5);
	assert.equal(parses, 1);
	await writeFile(
		file,
		WEEKS_JSON({ key: { lat: 1.5, lon: 2, threshold: 0.03 } }),
		"utf8",
	);
	await utimes(file, 2_000, 2_000);
	assert.equal((await read(file))?.lat, 1.5);
	assert.equal(parses, 2);
	await writeFile(file, "{broken", "utf8");
	await utimes(file, 3_000, 3_000);
	assert.equal(await read(file), null);
	await rm(file);
	assert.equal(await read(file), null);
});

test("the year's counts can follow other groups, sounds counting every week", () => {
	const counts = yearCounts(
		weeks(),
		SPECIES,
		(row) =>
			row.taxonGroup === "Anthropogenic" || row.sciName === "Calypte anna",
		GEO_IDS,
	);
	// The siren every week; Anna's Hummingbird isn't on any week's list.
	assert.deepEqual(counts.species, Array(48).fill(1));
	assert.deepEqual(counts.rare, Array(48).fill(0));
});
