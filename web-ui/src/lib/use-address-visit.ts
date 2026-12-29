import { useQuery } from "@tanstack/react-query";

import {
	type AddressVisit,
	readVisit,
	type StationAddress,
} from "./station-address.ts";
import { useClientValue } from "./use-client-value.ts";

const ANSWER_WITHIN_MS = 5_000;
const ASK_AGAIN_MS = 5 * 60_000;

/** Whether the name leads this device to the station it is already looking at,
 * and not to nothing, or to another station. */
async function nameLeadsHere({ name, runId }: StationAddress) {
	const { protocol, port } = window.location;
	try {
		const response = await fetch(
			`${protocol}//${name}${port ? `:${port}` : ""}/api/address`,
			{
				cache: "no-store",
				credentials: "omit",
				signal: AbortSignal.timeout(ANSWER_WITHIN_MS),
			},
		);
		return ((await response.json()) as { id?: unknown }).id === runId;
	} catch {
		return false;
	}
}

/** How this device opened the station; null until the station has said where it is. */
export function useAddressVisit(
	address: StationAddress | undefined,
): AddressVisit | null {
	const host = useClientValue<string | null>(
		() => window.location.hostname,
		null,
	);
	const unsure =
		address !== undefined &&
		host !== null &&
		readVisit(address, host, undefined).kind === "checking";
	const { data: nameWorks } = useQuery({
		queryKey: ["station-name-works", address?.name, address?.runId],
		queryFn: () => nameLeadsHere(address as StationAddress),
		enabled: unsure,
		staleTime: ASK_AGAIN_MS,
		retry: false,
	});
	return address && host !== null ? readVisit(address, host, nameWorks) : null;
}
