import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireUnlocked } from "~/lib/auth.ts";

import {
	sendEveryPaintingRequest,
	sendPaintingRequest,
} from "./painting-requests.server.ts";

export const requestPaintingFn = createServerFn({ method: "POST" })
	.middleware([requireUnlocked])
	.validator(
		z.object({
			comName: z.string().trim().min(1).max(200),
			sciName: z.string().trim().min(1).max(200),
		}),
	)
	.handler(({ data }) => sendPaintingRequest(data));

export const requestEveryPaintingFn = createServerFn({ method: "POST" })
	.middleware([requireUnlocked])
	.handler(() => sendEveryPaintingRequest());
