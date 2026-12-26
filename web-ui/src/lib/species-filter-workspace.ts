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

/** One tab per check, in the order the station makes them; "exceptions" overrules them. */
export const SPECIES_FILTER_TABS = [
	"groups",
	"location",
	"rare",
	"exceptions",
] as const;

export type SpeciesFilterTab = (typeof SPECIES_FILTER_TABS)[number];

/** The view with nothing chosen; the address leaves these out. */
export const SPECIES_FILTER_DEFAULT_SEARCH = {
	tab: "groups",
	show: "saved",
	page: 1,
	sort: "species",
	direction: "asc",
} as const;

export const speciesFilterWorkspaceSearchSchema = z.object({
	tab: z
		.enum(SPECIES_FILTER_TABS)
		.default(SPECIES_FILTER_DEFAULT_SEARCH.tab)
		.catch(SPECIES_FILTER_DEFAULT_SEARCH.tab),
	show: z
		.enum(SPECIES_SHOW_FILTERS)
		.default(SPECIES_FILTER_DEFAULT_SEARCH.show)
		.catch(SPECIES_FILTER_DEFAULT_SEARCH.show),
	page: pageParam,
	sort: z
		.enum(SPECIES_FILTER_SORTS)
		.default(SPECIES_FILTER_DEFAULT_SEARCH.sort)
		.catch(SPECIES_FILTER_DEFAULT_SEARCH.sort),
	direction: z
		.enum(["asc", "desc"])
		.default(SPECIES_FILTER_DEFAULT_SEARCH.direction)
		.catch(SPECIES_FILTER_DEFAULT_SEARCH.direction),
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
