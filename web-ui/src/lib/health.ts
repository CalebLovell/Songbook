import { queryOptions } from "@tanstack/react-query";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { loadStationHealth } from "./health.server.ts";
import { saveReservedAddress } from "./station-address.server.ts";

export const getStationHealth = createServerFn({ method: "GET" }).handler(() =>
	loadStationHealth(),
);

export const saveReservedAddressFn = createServerFn({ method: "POST" })
	.validator(z.object({ number: z.ipv4() }))
	.handler(({ data }) => saveReservedAddress(data.number));

export const stationHealthQuery = queryOptions({
	queryKey: ["station-health"],
	queryFn: () => getStationHealth(),
});
