import { queryOptions } from "@tanstack/react-query";
import { createServerFn } from "@tanstack/react-start";

import {
	checkForUpdates,
	loadUpdateState,
	startUpdater,
} from "./updates.server.ts";

const getUpdateState = createServerFn({ method: "GET" }).handler(() =>
	loadUpdateState(),
);

export const updateStateQuery = queryOptions({
	queryKey: ["update-state"],
	queryFn: () => getUpdateState(),
});

export const checkForUpdatesFn = createServerFn({ method: "POST" }).handler(
	() => checkForUpdates(),
);

export const installUpdateFn = createServerFn({ method: "POST" }).handler(() =>
	startUpdater("install"),
);
