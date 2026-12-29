import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import type { NetworkInterfaceInfo } from "node:os";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { parseStationConfig } from "./settings-config.server.ts";
import {
	defaultRoute,
	networksFrom,
	parseReserved,
	saveReservedAddress,
	stationName,
} from "./station-address.server.ts";

const entry = (address: string, more: Partial<NetworkInterfaceInfo> = {}) =>
	({
		address,
		family: "IPv4",
		internal: false,
		mac: "b8:27:eb:00:00:01",
		...more,
	}) as NetworkInterfaceInfo;

test("the name is the Pi's own, and always safe to put in a header", () => {
	assert.equal(stationName("songbook-2"), "songbook-2.local");
	assert.equal(stationName("Songbook.lan"), "songbook.local");
	assert.equal(stationName("odd; name"), "songbook.local");
});

test("the router is read from the default route with the lowest metric", () => {
	const table = [
		"Iface\tDestination\tGateway\tFlags\tRefCnt\tUse\tMetric\tMask",
		"wlan0\t00000000\t0144A8C0\t0003\t0\t0\t600\t00000000",
		"eth0\t00000000\t0101A8C0\t0003\t0\t0\t100\t00000000",
		"wlan0\t0044A8C0\t00000000\t0001\t0\t0\t600\t00FCFFFF",
	].join("\n");
	assert.deepEqual(defaultRoute(table), {
		device: "eth0",
		router: "192.168.1.1",
	});
	assert.equal(defaultRoute("Iface\n"), null);
});

test("only real IPv4 addresses are offered, the router's network first", () => {
	const networks = networksFrom(
		{
			lo: [entry("127.0.0.1", { internal: true })],
			eth0: [entry("169.254.3.4")],
			wlan1: [entry("10.0.0.5")],
			wlan0: [
				entry("192.168.68.78"),
				{ ...entry("fe80::1"), family: "IPv6" } as NetworkInterfaceInfo,
			],
		},
		"wlan0",
	);
	assert.deepEqual(
		networks.map((each) => each.number),
		["192.168.68.78", "10.0.0.5"],
	);
});

test("a reservation is saved beside the other settings and read back", async () => {
	const settingsPath = path.join(
		await mkdtemp(path.join(tmpdir(), "address-")),
		"songbook.conf",
	);
	await writeFile(settingsPath, 'SITE_NAME="Backyard"\n');
	const networks = [{ number: "192.168.68.78", mac: "b8:27:eb:00:00:01" }];
	await saveReservedAddress("192.168.68.78", { settingsPath, networks });
	const saved = parseStationConfig(await readFile(settingsPath, "utf8"));
	assert.equal(saved.SITE_NAME, "Backyard");
	assert.deepEqual(parseReserved(saved.RESERVED_ADDRESS), networks[0]);
	await assert.rejects(
		saveReservedAddress("192.168.68.99", { settingsPath, networks }),
		/number has changed/,
	);
	assert.equal(parseReserved(undefined), null);
});
