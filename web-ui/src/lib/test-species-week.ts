import type { SpeciesFilterWeek } from "./species-filter-data.ts";

/** A typical ready week for tests. */
export const SAMPLE_WEEK: Extract<SpeciesFilterWeek, { state: "ready" }> = {
	state: "ready",
	week: 1,
	possible: 272,
	rare: 92,
	latitude: 0,
	longitude: 0,
	year: { species: Array(48).fill(0), rare: Array(48).fill(0) },
	changes: { arrived: [], gone: [], arriving: [], leaving: [] },
};
