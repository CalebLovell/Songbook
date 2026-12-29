import { useQuery } from "@tanstack/react-query";

import { stationHealthQuery } from "./health.ts";
import {
	type HealthAttention,
	healthAttention,
	healthCards,
} from "./health-cards.ts";
import { updateStateQuery } from "./updates.ts";
import { useAddressVisit } from "./use-address-visit.ts";

const INTERVAL_MS = 60_000;

export function useHealthMark(): HealthAttention | null {
	const { data: health } = useQuery({
		...stationHealthQuery,
		refetchInterval: INTERVAL_MS,
	});
	const { data: updates } = useQuery({
		...updateStateQuery,
		refetchInterval: INTERVAL_MS,
	});
	const visit = useAddressVisit(health?.checks.address);
	if (!health) return null;
	return healthAttention(healthCards(health, updates ?? null, visit));
}
