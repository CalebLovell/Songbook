import assert from "node:assert/strict";
import { test } from "node:test";

import { byName, readVisit, type StationAddress } from "./station-address.ts";

const WIFI = { number: "192.168.68.78", mac: "b8:27:eb:00:00:01" };
const ADDRESS: StationAddress = {
	name: "songbook.local",
	networks: [WIFI],
	router: "192.168.68.1",
	reserved: null,
	runId: "this-run",
};

test("a name is fine as it is, whichever network name was used", () => {
	for (const host of ["songbook.local", "songbook.lan", "songbook"])
		assert.deepEqual(readVisit(ADDRESS, host, undefined), {
			kind: "name",
			shown: host,
			number: WIFI.number,
		});
});

test("the Pi's own browser and a station with no network show the name", () => {
	assert.deepEqual(readVisit(ADDRESS, "localhost", undefined), {
		kind: "name",
		shown: "songbook.local",
		number: WIFI.number,
	});
	assert.deepEqual(
		readVisit({ ...ADDRESS, networks: [] }, "songbookbirds.com", undefined),
		{ kind: "name", shown: "songbook.local", number: null },
	);
});

test("a number waits for the name's answer, then follows it", () => {
	const visit = (works: boolean | undefined) =>
		readVisit(ADDRESS, WIFI.number, works);
	assert.equal(visit(undefined).kind, "checking");
	assert.equal(visit(true).kind, "name-works");
	assert.deepEqual(visit(false), {
		kind: "number-only",
		network: WIFI,
		was: null,
	});
});

test("a reserved number is settled until the router gives out another", () => {
	const reserved = { ...ADDRESS, reserved: WIFI };
	assert.equal(readVisit(reserved, WIFI.number, undefined).kind, "reserved");
	const moved = { ...WIFI, number: "192.168.68.90" };
	assert.deepEqual(
		readVisit({ ...reserved, networks: [moved] }, moved.number, false),
		{ kind: "number-only", network: moved, was: WIFI.number },
	);
});

test("a reservation restored from another Pi's backup doesn't count", () => {
	const other = { ...WIFI, mac: "b8:27:eb:00:00:99" };
	assert.deepEqual(
		readVisit({ ...ADDRESS, reserved: other }, WIFI.number, false),
		{ kind: "number-only", network: WIFI, was: null },
	);
});

test("the name's link keeps the port and the page", () => {
	assert.equal(
		byName("songbook.local", "http://192.168.68.78:5199/station?a=1"),
		"http://songbook.local:5199/station?a=1",
	);
});
