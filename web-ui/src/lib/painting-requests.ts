import { queryOptions } from "@tanstack/react-query";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import {
	sendEveryPaintingRequest,
	sendPaintingRequest,
	unpaintedSpecies,
} from "./painting-requests.server.ts";

export const requestPaintingFn = createServerFn({ method: "POST" })
	.validator(
		z.object({
			comName: z.string().trim().min(1).max(200),
			sciName: z.string().trim().min(1).max(200),
		}),
	)
	.handler(({ data }) => sendPaintingRequest(data));

export const requestEveryPaintingFn = createServerFn({
	method: "POST",
}).handler(() => sendEveryPaintingRequest());

const getUnpaintedCount = createServerFn({ method: "GET" }).handler(
	async () => (await unpaintedSpecies()).length,
);

export const unpaintedCountQuery = queryOptions({
	queryKey: ["unpainted-count"],
	queryFn: () => getUnpaintedCount(),
});
