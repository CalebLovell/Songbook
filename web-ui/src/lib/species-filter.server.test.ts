import assert from "node:assert/strict";
import {
	chmod,
	mkdtemp,
	readdir,
	readFile,
	stat,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
	loadInstalledSpeciesCatalog,
	loadSpeciesFilterPage,
	loadSpeciesGroupDefinitions,
	parseSpeciesList,
	resolveSpeciesLabelsPath,
	resolveSpeciesListDirectory,
	saveSpeciesFilterLists,
} from "./species-filter.server.ts";
import { speciesFilterResetInput } from "./species-filter-data.ts";

async function fixture() {
	const root = await mkdtemp(path.join(tmpdir(), "songbook-species-filter-"));
	const lists = path.join(root, "lists");
	const labels = path.join(root, "labels.txt");
	await import("node:fs/promises").then(({ mkdir }) => mkdir(lists));
	await writeFile(
		labels,
		[
			"Sciurus carolinensis_Eastern Gray Squirrel",
			"Canis latrans_Coyote",
			"Unknownus modelii",
			"",
		].join("\n"),
		"utf8",
	);
	await writeFile(
		path.join(lists, "include_species_list.txt"),
		"Canis latrans_Coyote\n",
		"utf8",
	);
	await writeFile(
		path.join(lists, "exclude_species_list.txt"),
		"Sciurus carolinensis\nStale species_Old name\n",
		"utf8",
	);
	await writeFile(
		path.join(lists, "whitelist_species_list.txt"),
		"Canis latrans_Coyote\n",
		"utf8",
	);
	const database = new DatabaseSync(":memory:");
	database.exec(
		"CREATE TABLE detections (Date TEXT, Time TEXT, Sci_Name TEXT, Com_Name TEXT, Confidence REAL, File_Name TEXT)",
	);
	const insert = database.prepare(
		"INSERT INTO detections VALUES (?, ?, ?, ?, ?, ?)",
	);
	insert.run(
		"2026-07-30",
		"22:00",
		"Canis latrans",
		"Coyote",
		0.71,
		"coyote-a.mp3",
	);
	insert.run(
		"2026-07-31",
		"01:00",
		"Canis latrans",
		"Coyote",
		0.93,
		"coyote-a.mp3",
	);
	insert.run(
		"2026-07-29",
		"08:00",
		"Sciurus carolinensis",
		"Eastern Gray Squirrel",
		0.82,
		"squirrel-a.mp3",
	);
	return { root, lists, labels, database };
}

test("environment overrides resolve the lists folder and labels file lazily", () => {
	const oldLists = process.env.SONGBOOK_LISTS_DIR;
	const oldLabels = process.env.SONGBOOK_LABELS_PATH;
	process.env.SONGBOOK_LISTS_DIR = path.resolve("fixture", "lists");
	process.env.SONGBOOK_LABELS_PATH = path.resolve("fixture", "labels.txt");
	try {
		assert.equal(
			resolveSpeciesListDirectory(),
			path.resolve("fixture", "lists"),
		);
		assert.equal(
			resolveSpeciesLabelsPath(),
			path.resolve("fixture", "labels.txt"),
		);
	} finally {
		if (oldLists === undefined) delete process.env.SONGBOOK_LISTS_DIR;
		else process.env.SONGBOOK_LISTS_DIR = oldLists;
		if (oldLabels === undefined) delete process.env.SONGBOOK_LABELS_PATH;
		else process.env.SONGBOOK_LABELS_PATH = oldLabels;
	}
});

test("list parser accepts scientific-only and legacy scientific_common lines", () => {
	const catalog = [
		{ sciName: "Canis latrans", comName: "Coyote" },
		{ sciName: "Sciurus carolinensis", comName: "Eastern Gray Squirrel" },
	];
	assert.deepEqual(
		parseSpeciesList(
			"Canis latrans\nSciurus carolinensis_Eastern Gray Squirrel\nold_unknown\n",
			catalog,
		),
		{
			known: ["Canis latrans", "Sciurus carolinensis"],
			unresolved: ["old_unknown"],
		},
	);
});

test("page joins policy files with detection history and preserves unresolved lines", async () => {
	const item = await fixture();
	try {
		const page = await loadSpeciesFilterPage({
			listDirectory: item.lists,
			labelsPath: item.labels,
			database: item.database,
		});
		assert.equal(page.customMode, true);
		assert.deepEqual(page.unresolved.excluded, ["Stale species_Old name"]);
		assert.deepEqual(
			page.rows.map(({ sciName }) => sciName),
			["Canis latrans", "Sciurus carolinensis"],
		);
		assert.deepEqual(page.rows[0]?.history, {
			detections: 2,
			maxConfidence: 0.93,
			lastSeen: "2026-07-31T01:00",
			recordings: 2,
		});
		assert.equal(page.rows[0]?.custom, true);
		assert.equal(page.rows[0]?.whitelisted, true);
		assert.equal(page.rows[1]?.excluded, true);
		assert.match(page.revision, /^[a-f0-9]{64}$/);
	} finally {
		item.database.close();
	}
});

test("missing list files are treated as empty and recorded as absent", async () => {
	const item = await fixture();
	try {
		await import("node:fs/promises").then(({ rm }) =>
			rm(path.join(item.lists, "whitelist_species_list.txt")),
		);
		const page = await loadSpeciesFilterPage({
			listDirectory: item.lists,
			labelsPath: item.labels,
			database: item.database,
		});
		assert.equal(page.listFiles.whitelisted, false);
		assert.equal(
			page.rows.some((row) => row.whitelisted),
			false,
		);
	} finally {
		item.database.close();
	}
});

test("save writes canonical sorted lists, preserves unknowns, modes, and revision safety", async () => {
	const item = await fixture();
	try {
		const includePath = path.join(item.lists, "include_species_list.txt");
		await chmod(includePath, 0o640);
		const beforeMode = (await stat(includePath)).mode & 0o777;
		const page = await loadSpeciesFilterPage({
			listDirectory: item.lists,
			labelsPath: item.labels,
			database: item.database,
		});
		const result = await saveSpeciesFilterLists(
			{
				revision: page.revision,
				custom: ["Sciurus carolinensis", "Canis latrans"],
				excluded: [],
				whitelisted: ["Sciurus carolinensis"],
				removeUnresolved: [],
			},
			{
				listDirectory: item.lists,
				labelsPath: item.labels,
				database: item.database,
			},
		);
		assert.notEqual(result.revision, page.revision);
		assert.equal(
			await readFile(includePath, "utf8"),
			"Canis latrans_Coyote\nSciurus carolinensis_Eastern Gray Squirrel\n",
		);
		assert.equal(
			await readFile(path.join(item.lists, "exclude_species_list.txt"), "utf8"),
			"Stale species_Old name\n",
		);
		assert.equal((await stat(includePath)).mode & 0o777, beforeMode);
		await assert.rejects(
			saveSpeciesFilterLists(
				{
					revision: page.revision,
					custom: [],
					excluded: [],
					whitelisted: [],
					removeUnresolved: [],
				},
				{
					listDirectory: item.lists,
					labelsPath: item.labels,
					database: item.database,
				},
			),
			/changed since this page was loaded/i,
		);
		assert.deepEqual((await readdir(item.lists)).sort(), [
			"exclude_species_list.txt",
			"include_species_list.txt",
			"whitelist_species_list.txt",
		]);
	} finally {
		item.database.close();
	}
});

test("save removes only explicitly named unresolved tokens", async () => {
	const item = await fixture();
	try {
		const dependencies = {
			listDirectory: item.lists,
			labelsPath: item.labels,
			database: item.database,
		};
		const page = await loadSpeciesFilterPage(dependencies);
		await saveSpeciesFilterLists(
			{
				revision: page.revision,
				custom: ["Canis latrans"],
				excluded: ["Sciurus carolinensis"],
				whitelisted: ["Canis latrans"],
				removeUnresolved: [{ list: "excluded", raw: "Stale species_Old name" }],
			},
			dependencies,
		);
		assert.equal(
			await readFile(path.join(item.lists, "exclude_species_list.txt"), "utf8"),
			"Sciurus carolinensis_Eastern Gray Squirrel\n",
		);
	} finally {
		item.database.close();
	}
});

test("save enforces exclusion precedence and keeps Always species in Custom scope", async () => {
	const item = await fixture();
	try {
		const dependencies = {
			listDirectory: item.lists,
			labelsPath: item.labels,
			database: item.database,
		};
		const page = await loadSpeciesFilterPage(dependencies);
		await saveSpeciesFilterLists(
			{
				revision: page.revision,
				custom: ["Canis latrans", "Sciurus carolinensis"],
				excluded: ["Sciurus carolinensis"],
				whitelisted: ["Canis latrans", "Sciurus carolinensis"],
				removeUnresolved: [],
			},
			dependencies,
		);
		assert.equal(
			await readFile(path.join(item.lists, "include_species_list.txt"), "utf8"),
			"Canis latrans_Coyote\n",
		);
		assert.equal(
			await readFile(
				path.join(item.lists, "whitelist_species_list.txt"),
				"utf8",
			),
			"Canis latrans_Coyote\n",
		);
	} finally {
		item.database.close();
	}
});

test("catalog lists the classifier's species from labels.txt", async () => {
	const item = await fixture();
	try {
		await writeFile(
			item.labels,
			[
				"Leuconotopicus villosus_Hairy Woodpecker",
				"Homo sapiens_Human",
				"Canis latrans_Coyote",
				"",
			].join("\n"),
			"utf8",
		);
		assert.deepEqual(
			await loadInstalledSpeciesCatalog({ labelsPath: item.labels }),
			[
				{ sciName: "Canis latrans", comName: "Coyote" },
				{ sciName: "Leuconotopicus villosus", comName: "Hairy Woodpecker" },
				{ sciName: "Homo sapiens", comName: "Human" },
			],
		);
	} finally {
		item.database.close();
	}
});

test("without labels.txt there is no catalog to fall back on", async () => {
	const item = await fixture();
	try {
		await import("node:fs/promises").then(({ rm }) => rm(item.labels));
		await assert.rejects(
			loadInstalledSpeciesCatalog({ labelsPath: item.labels }),
			/ENOENT/,
		);
	} finally {
		item.database.close();
	}
});

async function groupsFixture() {
	const item = await fixture();
	const groupsPath = path.join(item.root, "species_groups.json");
	await writeFile(
		groupsPath,
		JSON.stringify({
			groups: [
				{
					key: "mammals",
					label: "Other mammals",
					description: "Every other mammal.",
					recommended: false,
					default: true,
					species: ["Felis catus"],
				},
				{
					key: "backyard",
					label: "Backyard animals",
					description: "Squirrels and coyotes.",
					recommended: true,
					default: true,
					species: ["Sciurus carolinensis", "Canis latrans", "Tamias striatus"],
				},
				{
					key: "insects",
					label: "Insects",
					description: "Crickets.",
					recommended: false,
					default: false,
					species: ["Gryllus pennsylvanicus"],
				},
			],
		}),
		"utf8",
	);
	const settingsPath = path.join(item.root, "songbook.conf");
	await writeFile(settingsPath, "LATITUDE=0\nLONGITUDE=0\n", "utf8");
	const dependencies = {
		listDirectory: item.lists,
		labelsPath: item.labels,
		groupsPath,
		settingsPath,
		database: item.database,
	};
	const groupsFile = path.join(item.lists, "species_groups.txt");
	return { ...item, groupsPath, groupsFile, settingsPath, dependencies };
}

const enabledKeys = (page: Awaited<ReturnType<typeof loadSpeciesFilterPage>>) =>
	page.groups.filter((group) => group.enabled).map((group) => group.key);

test("without species_groups.txt every group uses its default, in the file's order", async () => {
	const item = await groupsFixture();
	try {
		const page = await loadSpeciesFilterPage(item.dependencies);
		assert.deepEqual(
			page.groups.map((group) => group.key),
			["mammals", "backyard", "insects"],
		);
		assert.deepEqual(enabledKeys(page), ["mammals", "backyard"]);
		assert.deepEqual(
			page.groups.map(({ species }) => species),
			[1, 3, 1],
		);
	} finally {
		item.database.close();
	}
});

test("an empty species_groups.txt turns every group off; unknown keys are ignored", async () => {
	const item = await groupsFixture();
	try {
		await writeFile(item.groupsFile, "", "utf8");
		assert.deepEqual(
			enabledKeys(await loadSpeciesFilterPage(item.dependencies)),
			[],
		);
		await writeFile(item.groupsFile, "insects\nretired_group\n", "utf8");
		assert.deepEqual(
			enabledKeys(await loadSpeciesFilterPage(item.dependencies)),
			["insects"],
		);
	} finally {
		item.database.close();
	}
});

test("a missing or broken groups definition leaves the page without groups", async () => {
	const item = await groupsFixture();
	try {
		await writeFile(item.groupsPath, "{not json", "utf8");
		assert.deepEqual(
			(await loadSpeciesFilterPage(item.dependencies)).groups,
			[],
		);
		const page = await loadSpeciesFilterPage({
			...item.dependencies,
			groupsPath: path.join(item.root, "missing.json"),
		});
		assert.deepEqual(page.groups, []);
		assert.equal(page.rows.length, 2);
	} finally {
		item.database.close();
	}
});

test("groups save with the lists in definition order and round-trip", async () => {
	const item = await groupsFixture();
	try {
		const page = await loadSpeciesFilterPage(item.dependencies);
		const result = await saveSpeciesFilterLists(
			{
				revision: page.revision,
				custom: ["Canis latrans"],
				excluded: [],
				whitelisted: [],
				removeUnresolved: [],
				groups: ["insects", "backyard"],
			},
			item.dependencies,
		);
		assert.equal(
			await readFile(item.groupsFile, "utf8"),
			"backyard\ninsects\n",
		);
		const after = await loadSpeciesFilterPage(item.dependencies);
		assert.equal(after.revision, result.revision);
		assert.deepEqual(enabledKeys(after), ["backyard", "insects"]);
		assert.equal(
			after.rows.find((row) => row.custom)?.sciName,
			"Canis latrans",
		);

		await saveSpeciesFilterLists(
			{
				revision: after.revision,
				custom: [],
				excluded: [],
				whitelisted: [],
				removeUnresolved: [],
				groups: [],
			},
			item.dependencies,
		);
		assert.equal(await readFile(item.groupsFile, "utf8"), "");
		assert.deepEqual(
			enabledKeys(await loadSpeciesFilterPage(item.dependencies)),
			[],
		);
	} finally {
		item.database.close();
	}
});

test("a list-only save leaves species_groups.txt alone", async () => {
	const item = await groupsFixture();
	try {
		const page = await loadSpeciesFilterPage(item.dependencies);
		await saveSpeciesFilterLists(
			{
				revision: page.revision,
				custom: [],
				excluded: [],
				whitelisted: [],
				removeUnresolved: [],
			},
			item.dependencies,
		);
		assert.equal(
			(await readdir(item.lists)).includes("species_groups.txt"),
			false,
		);
	} finally {
		item.database.close();
	}
});

test("the revision covers species_groups.txt", async () => {
	const item = await groupsFixture();
	try {
		const before = await loadSpeciesFilterPage(item.dependencies);
		await writeFile(item.groupsFile, "backyard\n", "utf8");
		const after = await loadSpeciesFilterPage(item.dependencies);
		assert.notEqual(after.revision, before.revision);
		await assert.rejects(
			saveSpeciesFilterLists(
				{
					revision: before.revision,
					custom: [],
					excluded: [],
					whitelisted: [],
					removeUnresolved: [],
					groups: [],
				},
				item.dependencies,
			),
			/changed since this page was loaded/i,
		);
		assert.equal(await readFile(item.groupsFile, "utf8"), "backyard\n");
	} finally {
		item.database.close();
	}
});

test("unknown group keys are refused and nothing is written", async () => {
	const item = await groupsFixture();
	try {
		const page = await loadSpeciesFilterPage(item.dependencies);
		await assert.rejects(
			saveSpeciesFilterLists(
				{
					revision: page.revision,
					custom: [],
					excluded: [],
					whitelisted: [],
					removeUnresolved: [],
					groups: ["backyard", "dragons"],
				},
				item.dependencies,
			),
			/Unknown species group: dragons/,
		);
		assert.equal(
			await readFile(path.join(item.lists, "include_species_list.txt"), "utf8"),
			"Canis latrans_Coyote\n",
		);
		assert.equal(
			(await readdir(item.lists)).includes("species_groups.txt"),
			false,
		);
	} finally {
		item.database.close();
	}
});

test("reset removes species_groups.txt so every group returns to its default", async () => {
	const item = await groupsFixture();
	try {
		await writeFile(item.groupsFile, "insects\n", "utf8");
		const page = await loadSpeciesFilterPage(item.dependencies);
		assert.deepEqual(enabledKeys(page), ["insects"]);
		await saveSpeciesFilterLists(
			speciesFilterResetInput(page.revision),
			item.dependencies,
		);
		assert.deepEqual((await readdir(item.lists)).sort(), [
			"exclude_species_list.txt",
			"include_species_list.txt",
			"whitelist_species_list.txt",
		]);
		assert.deepEqual(
			enabledKeys(await loadSpeciesFilterPage(item.dependencies)),
			["mammals", "backyard"],
		);
		const config = await readFile(item.settingsPath, "utf8");
		assert.match(config, /^LOCATION_FILTER=1$/m);
		assert.match(config, /^RARE_SPECIES_CHECK=1$/m);
		assert.match(config, /^LATITUDE=0$/m);
	} finally {
		item.database.close();
	}
});

test("the shipped species_groups.json loads with Birds first and nothing recommended", async () => {
	const groups = await loadSpeciesGroupDefinitions({
		groupsPath: path.resolve("../station/model/species_groups.json"),
	});
	assert.deepEqual(
		groups.map((group) => group.key),
		[
			"birds",
			"wild_mammals",
			"domestic",
			"human_nature",
			"insects",
			"frogs_toads",
			"reptiles",
			"fish",
		],
	);
	assert.equal(
		groups.length % 2,
		0,
		"an even number keeps the two columns level",
	);
	assert.equal(
		groups.some((group) => group.recommended),
		false,
	);
	assert.equal(groups[0]?.label, "Birds");
	assert.equal(groups[2]?.label, "Domestic mammals");
	assert.deepEqual(
		groups.filter((group) => group.default).map((group) => group.key),
		["birds", "wild_mammals"],
	);
});

test("the switches read from the config, on when missing, and save into it", async () => {
	const item = await groupsFixture();
	try {
		const page = await loadSpeciesFilterPage(item.dependencies);
		assert.equal(page.locationFilter, true);
		assert.equal(page.rareSpeciesCheck, true);
		assert.equal(page.rareMinimum, 0.85);
		const result = await saveSpeciesFilterLists(
			{
				revision: page.revision,
				custom: ["Canis latrans"],
				excluded: ["Sciurus carolinensis"],
				whitelisted: ["Canis latrans"],
				removeUnresolved: [],
				locationFilter: false,
			},
			item.dependencies,
		);
		assert.equal(
			await readFile(item.settingsPath, "utf8"),
			"LATITUDE=0\nLONGITUDE=0\nLOCATION_FILTER=0\n",
		);
		const after = await loadSpeciesFilterPage(item.dependencies);
		assert.equal(after.locationFilter, false);
		assert.equal(after.rareSpeciesCheck, true);
		assert.equal(after.revision, result.revision);
		assert.notEqual(after.revision, page.revision);
		await assert.rejects(
			saveSpeciesFilterLists(
				{
					revision: page.revision,
					custom: [],
					excluded: [],
					whitelisted: [],
					removeUnresolved: [],
					rareSpeciesCheck: false,
				},
				item.dependencies,
			),
			/changed since this page was loaded/i,
		);
		assert.doesNotMatch(
			await readFile(item.settingsPath, "utf8"),
			/RARE_SPECIES_CHECK/,
		);
	} finally {
		item.database.close();
	}
});

test("a hand edit of a switch changes the revision", async () => {
	const item = await groupsFixture();
	try {
		const before = await loadSpeciesFilterPage(item.dependencies);
		await writeFile(
			item.settingsPath,
			"LATITUDE=0\nLONGITUDE=0\nRARE_SPECIES_CHECK=0\n",
			"utf8",
		);
		const after = await loadSpeciesFilterPage(item.dependencies);
		assert.equal(after.rareSpeciesCheck, false);
		assert.notEqual(after.revision, before.revision);
		await writeFile(
			item.settingsPath,
			"LATITUDE=1\nLONGITUDE=0\nRARE_SPECIES_CHECK=0\nCONFIDENCE=0.9\n",
			"utf8",
		);
		const moved = await loadSpeciesFilterPage(item.dependencies);
		assert.equal(moved.revision, after.revision);
		assert.equal(moved.rareMinimum, 0.9);
	} finally {
		item.database.close();
	}
});

test("rows carry their group and this week's standing from the station's week lists", async () => {
	const item = await groupsFixture();
	try {
		const modelDirectory = path.join(item.root, "model");
		await import("node:fs/promises").then(({ mkdir }) => mkdir(modelDirectory));
		await writeFile(
			path.join(modelDirectory, "BirdNET+_V3.0_Global_12K_Labels.csv"),
			[
				"ix,birdnet_id,scientific_name,common_name,taxon_group",
				"0,BN1,Canis latrans,Coyote,Mammalia",
				"1,BN2,Sciurus carolinensis,Eastern Gray Squirrel,Mammalia",
				"2,BN3,Homo sapiens,Human,Mammalia",
				"3,BN4,Tamias striatus,Eastern Chipmunk,Mammalia",
			].join("\n"),
			"utf8",
		);
		await writeFile(
			path.join(
				modelDirectory,
				"BirdNET+_Geomodel_V3.0.5_Global_14K_Labels.txt",
			),
			"BN1\tCanis latrans\tCoyote\nBN2\tSciurus carolinensis\tSquirrel\nBN3\tHomo sapiens\tHuman\nBN4\tTamias striatus\tChipmunk\n",
			"utf8",
		);
		const locationWeeksPath = path.join(item.root, "location_weeks.json");
		await writeFile(
			locationWeeksPath,
			JSON.stringify({
				key: { lat: 42.5, lon: -71.25, threshold: 0.03 },
				weeks: Array.from({ length: 48 }, () => ["BN1", "BN2", "BN3"]),
				likely: Array.from({ length: 48 }, () => ["BN1", "BN3"]),
			}),
			"utf8",
		);
		await writeFile(
			item.settingsPath,
			"LATITUDE=42.5\nLONGITUDE=-71.25\nSF_THRESH=0.03\n",
			"utf8",
		);
		const dependencies = {
			...item.dependencies,
			modelDirectory,
			locationWeeksPath,
			today: "2026-12-18",
		};
		const page = await loadSpeciesFilterPage(dependencies);
		assert.equal(page.modelSpecies, 3);
		assert.ok(page.week.state === "ready");
		const { state, week, possible, rare } = page.week;
		assert.deepEqual(
			{ state, week, possible, rare },
			{ state: "ready", week: 47, possible: 2, rare: 1 },
		);
		assert.deepEqual(
			page.rows.map(({ sciName, group, week }) => ({ sciName, group, week })),
			[
				{ sciName: "Canis latrans", group: "backyard", week: "allowed" },
				{ sciName: "Sciurus carolinensis", group: "backyard", week: "rare" },
			],
		);
		await writeFile(
			item.settingsPath,
			"LATITUDE=40\nLONGITUDE=-71.25\nSF_THRESH=0.03\n",
			"utf8",
		);
		const moved = await loadSpeciesFilterPage(dependencies);
		assert.deepEqual(moved.week, { state: "pending" });
		assert.equal(moved.rows[0]?.week, null);
	} finally {
		item.database.close();
	}
});
