import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { sendPaintingRequest } from "./painting-requests.server.ts";

export const requestPaintingFn = createServerFn({ method: "POST" })
	.validator(
		z.object({
			comName: z.string().trim().min(1).max(200),
			sciName: z.string().trim().min(1).max(200),
		}),
	)
	.handler(({ data }) => sendPaintingRequest(data));
