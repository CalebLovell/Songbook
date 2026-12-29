import "@tanstack/react-start/server-only";

import { readFile } from "node:fs/promises";
import {
	hostname,
	type NetworkInterfaceInfo,
	networkInterfaces,
} from "node:os";

import { isDemo } from "./demo.server.ts";
import { writeStationConfig } from "./settings-config.server.ts";
import type { StationAddress, StationNetwork } from "./station-address.ts";

const RUN_ID = crypto.randomUUID();
const DEFAULT_NAME = "songbook";

/** `songbook.local`: what avahi announces the Pi as. */
export function stationName(host = isDemo() ? DEFAULT_NAME : hostname()) {
	const label = host.split(".")[0].toLowerCase();
	return `${/^[a-z0-9-]+$/.test(label) ? label : DEFAULT_NAME}.local`;
}

/** What a page or a screen asks to learn if a name or number is this station. */
export function stationIdentity() {
	return { name: stationName(), id: RUN_ID };
}

/** The network and router of the default route in `/proc/net/route`, where an
 * address is hex with its bytes reversed. */
export function defaultRoute(
	table: string,
): { device: string; router: string } | null {
	let best: { device: string; router: string; metric: number } | null = null;
	for (const line of table.split("\n").slice(1)) {
		const [device, to, gateway, , , , metric] = line.trim().split(/\s+/);
		if (to !== "00000000" || !/^[0-9A-F]{8}$/i.test(gateway ?? "")) continue;
		if (gateway === "00000000") continue;
		if (best && best.metric <= Number(metric)) continue;
		const bytes = (gateway.match(/../g) ?? []).reverse();
		best = {
			device,
			router: bytes.map((byte) => Number.parseInt(byte, 16)).join("."),
			metric: Number(metric),
		};
	}
	return best && { device: best.device, router: best.router };
}

export function networksFrom(
	interfaces: NodeJS.Dict<NetworkInterfaceInfo[]>,
	first: string | undefined,
): StationNetwork[] {
	return Object.entries(interfaces)
		.sort(([a], [b]) => Number(b === first) - Number(a === first))
		.flatMap(([, entries]) => entries ?? [])
		.filter(
			(entry) =>
				entry.family === "IPv4" &&
				!entry.internal &&
				!entry.address.startsWith("169.254."),
		)
		.map((entry) => ({ number: entry.address, mac: entry.mac }));
}

export function parseReserved(
	value: string | undefined,
): StationNetwork | null {
	const [number, mac] = value?.trim().split(/\s+/) ?? [];
	return number && mac ? { number, mac } : null;
}

async function readRoute() {
	try {
		return defaultRoute(await readFile("/proc/net/route", "utf8"));
	} catch {
		return null;
	}
}

export async function readStationAddress(
	reserved: string | undefined,
): Promise<StationAddress> {
	const { name, id: runId } = stationIdentity();
	if (isDemo())
		return { name, networks: [], router: null, reserved: null, runId };
	const route = await readRoute();
	return {
		name,
		networks: networksFrom(networkInterfaces(), route?.device),
		router: route?.router ?? null,
		reserved: parseReserved(reserved),
		runId,
	};
}

/** Remembers that the router keeps `number` for this Pi. */
export async function saveReservedAddress(
	number: string,
	{
		settingsPath,
		networks = networksFrom(networkInterfaces(), undefined),
	}: { settingsPath?: string; networks?: StationNetwork[] } = {},
) {
	const network = networks.find((each) => each.number === number);
	if (!network)
		throw new Error("The station's number has changed. Reload the page.");
	try {
		await writeStationConfig(
			{ RESERVED_ADDRESS: `"${network.number} ${network.mac}"` },
			settingsPath,
		);
	} catch (error) {
		console.error("[settings] saving the reserved address failed:", error);
		throw new Error("This couldn't be saved.");
	}
}
