import { z } from "zod";

import { pageParam, textParam } from "~/lib/search-schema.ts";
import { SPECIES_SHOW_FILTERS } from "~/lib/species-filter-data.ts";
import { nextSort, type SortDirection } from "~/lib/table-sort.ts";

export const SPECIES_FILTER_SORTS = [
	"species",
	"scientific",
	"count",
	"status",
] as const;

export type SpeciesFilterSort = (typeof SPECIES_FILTER_SORTS)[number];

/** One tab per check, in the order a sound passes them; "species" is the overrides table. */
export const SPECIES_FILTER_TABS = [
	"location",
	"rare",
	"groups",
	"species",
] as const;

export type SpeciesFilterTab = (typeof SPECIES_FILTER_TABS)[number];

export const speciesFilterWorkspaceSearchSchema = z.object({
	tab: z.enum(SPECIES_FILTER_TABS).default("location").catch("location"),
	show: z.enum(SPECIES_SHOW_FILTERS).default("all").catch("all"),
	page: pageParam,
	sort: z.enum(SPECIES_FILTER_SORTS).default("species").catch("species"),
	direction: z.enum(["asc", "desc"]).default("asc").catch("asc"),
	query: textParam,
});

export type SpeciesFilterWorkspaceSearch = z.output<
	typeof speciesFilterWorkspaceSearchSchema
>;

export const SPECIES_FILTER_DEFAULT_DIRECTION: Record<
	SpeciesFilterSort,
	SortDirection
> = {
	species: "asc",
	scientific: "asc",
	count: "desc",
	status: "asc",
};

export function nextSpeciesFilterSort(
	search: SpeciesFilterWorkspaceSearch,
	sort: SpeciesFilterSort,
): SpeciesFilterWorkspaceSearch {
	return nextSort(search, sort, SPECIES_FILTER_DEFAULT_DIRECTION);
}
