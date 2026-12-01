import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireUnlocked } from "~/lib/auth.ts";
import { isPainted } from "~/lib/illustrations.ts";
import { SOUND_CLASSES } from "~/lib/species-link.ts";

import { sendPaintingRequest } from "./painting-requests.server.ts";

export function canRequestPainting(sciName: string | null): boolean {
	return !!sciName && !SOUND_CLASSES.has(sciName) && !isPainted(sciName);
}

export const requestPaintingFn = createServerFn({ method: "POST" })
	.middleware([requireUnlocked])
	.validator(
		z.object({
			comName: z.string().trim().min(1).max(200),
			sciName: z.string().trim().min(1).max(200),
		}),
	)
	.handler(({ data }) => sendPaintingRequest(data));
