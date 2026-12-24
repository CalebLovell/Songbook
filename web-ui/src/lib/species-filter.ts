import { createServerFn } from "@tanstack/react-start";
import {
	loadSpeciesFilterPage,
	saveSpeciesFilterLists,
} from "./species-filter.server.ts";
import { speciesFilterSaveSchema } from "./species-filter-data.ts";

export const getSpeciesFilterPage = createServerFn({ method: "GET" }).handler(
	() => loadSpeciesFilterPage(),
);

export const saveSpeciesFilter = createServerFn({ method: "POST" })
	.validator(speciesFilterSaveSchema)
	.handler(({ data }) => saveSpeciesFilterLists(data));
