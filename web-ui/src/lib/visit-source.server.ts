import "@tanstack/react-start/server-only";

import { BlockList, isIP } from "node:net";
import { type NetworkInterfaceInfo, networkInterfaces } from "node:os";

/**
 * Tells a visit from the station's own network apart from one that arrived
 * from the internet. The site has no sign-in, so a station put behind a
 * tunnel, a reverse proxy or a forwarded port refuses those visits instead of
 * handing its controls to strangers. The public demo skips this (start.ts).
 */

// Browsers never send these; tunnels and reverse proxies add them.
const PROXY_HEADERS = [
	"cf-connecting-ip",
	"cf-ray",
	"forwarded",
	"via",
	"x-forwarded-for",
	"x-forwarded-host",
	"x-forwarded-proto",
	"x-real-ip",
];

// Name endings that only mean something on a home network, plus the ones some
// internet providers' routers hand out.
const LOCAL_NAME =
	/\.(local|lan|home|internal|localdomain|home\.arpa|fritz\.box|attlocal\.net|comcast\.net)$/;

type HeaderReader = { get(name: string): string | null };
type Interfaces = NodeJS.Dict<NetworkInterfaceInfo[]>;

/** The name or address in a Host header, without its port. */
function hostNameOf(host: string): string {
	const bracketed = /^\[([^\]]+)\]/.exec(host);
	if (bracketed) return bracketed[1];
	return host.replace(/:\d+$/, "").replace(/\.$/, "").toLowerCase();
}

/**
 * An address, a bare name such as `songbook` or `localhost`, or a name only a
 * home network has. A public name means a tunnel that hides itself, or another
 * website pointing its own name at the station to get past the browser's
 * same-origin rule.
 */
export function isLocalHost(host: string | null): boolean {
	if (!host) return true;
	const name = hostNameOf(host);
	return isIP(name) !== 0 || !name.includes(".") || LOCAL_NAME.test(name);
}

const privateAddresses = new BlockList();
for (const [network, prefix] of [
	["127.0.0.0", 8],
	["10.0.0.0", 8],
	["172.16.0.0", 12],
	["192.168.0.0", 16],
	["169.254.0.0", 16],
	["100.64.0.0", 10],
] as const) {
	privateAddresses.addSubnet(network, prefix, "ipv4");
}
privateAddresses.addAddress("::1", "ipv6");
privateAddresses.addSubnet("fc00::", 7, "ipv6");
privateAddresses.addSubnet("fe80::", 10, "ipv6");

/** Networks with public addresses, as every home with IPv6 has: a neighbour is
 * whoever shares one of the station's own subnets. */
function onOwnSubnet(
	address: string,
	family: "ipv4" | "ipv6",
	interfaces: Interfaces,
): boolean {
	const own = new BlockList();
	for (const entry of Object.values(interfaces).flat()) {
		if (!entry?.cidr || entry.family.toLowerCase() !== family) continue;
		const prefix = Number(entry.cidr.split("/")[1]);
		// DHCPv6 gives a /128, but the network around it is still a /64.
		own.addSubnet(
			entry.address,
			family === "ipv6" ? Math.min(prefix, 64) : prefix,
			family,
		);
	}
	return own.check(address, family);
}

/** Unknown counts as nearby: the other checks still apply. */
export function isNearbyAddress(
	peer: string | undefined,
	interfaces: () => Interfaces = networkInterfaces,
): boolean {
	const address = peer?.replace(/^::ffff:(?=\d+\.)/i, "").replace(/%.*$/, "");
	const version = isIP(address ?? "");
	if (!address || version === 0) return true;
	const family = version === 4 ? "ipv4" : "ipv6";
	return (
		privateAddresses.check(address, family) ||
		onOwnSubnet(address, family, interfaces())
	);
}

/** A tunnel on the Pi connects from the Pi itself, so the address alone never
 * gives it away. */
export function isLocalVisit(
	headers: HeaderReader,
	peer: string | undefined,
): boolean {
	return (
		!PROXY_HEADERS.some((name) => headers.get(name) !== null) &&
		isLocalHost(headers.get("host")) &&
		isNearbyAddress(peer)
	);
}
