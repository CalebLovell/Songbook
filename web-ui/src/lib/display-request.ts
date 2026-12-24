import { z } from "zod";

import { DISPLAY_COLORS } from "~/lib/display-raster.ts";
import { displayTouchSchema } from "~/lib/display-screens.ts";

const side = z.coerce.number().int().min(120).max(2560);
// 1920 by 1200, the largest small-computer screen worth a picture.
const MOST_PIXELS = 1920 * 1200;

/** A display's own description of itself: `?width=800&height=480&colors=ink`. */
export const displayRequestSchema = z
	.object({
		width: side,
		height: side,
		colors: z.enum(DISPLAY_COLORS).default("color"),
		/** `raw` is bare pixels; `deflate` is the same, raw-deflated. */
		format: z.enum(["png", "raw", "deflate"]).default("png"),
		/** Where the board is, as the last answer named it. */
		place: z.string().max(100).optional(),
		touch: displayTouchSchema.optional(),
	})
	.refine(({ width, height }) => width * height <= MOST_PIXELS, {
		message: "That is more pixels than a display picture can have",
	});
