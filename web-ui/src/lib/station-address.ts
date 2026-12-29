/**
 * How a station is opened. Its name (`songbook.local`) follows the Pi; its
 * number (`192.168.1.20`) is the router's to change, and a bookmark of it then
 * leads nowhere. The Address card steers each device to the name, and where the
 * name doesn't work, to reserving the number in the router.
 */

export type StationNetwork = { number: string; mac: string };

export type StationAddress = {
	/** The name the Pi answers to on its network, such as `songbook.local`. */
	name: string;
	/** Where the Pi is now, the network it reaches the router on first. */
	networks: StationNetwork[];
	router: string | null;
	/** What was last marked as reserved in the router. */
	reserved: StationNetwork | null;
	/** New each time the station starts: tells it from another one. */
	runId: string;
};

export type AddressVisit =
	/** By a name, which follows the Pi. */
	| { kind: "name"; shown: string; number: string | null }
	/** By number, and whether the name works here isn't known yet. */
	| { kind: "checking"; number: string }
	/** By number, on a device where the name works too. */
	| { kind: "name-works"; number: string }
	/** By number, on a device that can't open the name. */
	| { kind: "number-only"; network: StationNetwork; was: string | null }
	/** By a number the router keeps for the Pi. */
	| { kind: "reserved"; number: string };

/** True for an address in digits, as `location.hostname` gives it. */
export function isNumber(host: string): boolean {
	return host.startsWith("[") || /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
}

const isThisComputer = (host: string) =>
	host === "localhost" || host === "[::1]" || host.startsWith("127.");

export function readVisit(
	address: StationAddress,
	host: string,
	nameWorks: boolean | undefined,
): AddressVisit {
	const network =
		address.networks.find((each) => each.number === host) ??
		address.networks[0];
	if (!network || isThisComputer(host) || !isNumber(host))
		return {
			kind: "name",
			shown: network && !isThisComputer(host) ? host : address.name,
			number: network?.number ?? null,
		};
	const { reserved } = address;
	const samePi = reserved?.mac === network.mac;
	if (samePi && reserved?.number === network.number)
		return { kind: "reserved", number: network.number };
	if (nameWorks === undefined)
		return { kind: "checking", number: network.number };
	if (nameWorks) return { kind: "name-works", number: network.number };
	return {
		kind: "number-only",
		network,
		was: samePi ? (reserved?.number ?? null) : null,
	};
}

/** The station's name in place of the number, on the same port and page. */
export function byName(name: string, href: string): string {
	const url = new URL(href);
	url.hostname = name;
	return url.href;
}
