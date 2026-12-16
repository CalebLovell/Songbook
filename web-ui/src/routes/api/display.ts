import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { readDisplayImage } from "~/lib/display.server.ts";
import { displayRequestSchema } from "~/lib/display-request.ts";

/**
 * Display mode as a picture, for screens with no browser of their own. The
 * screen says how big it is and gets the day's birds drawn to fit:
 * `/api/display?width=800&height=480&colors=ink&format=raw`. `raw` is bare
 * pixels for a board to copy to its screen. docs/DISPLAYS.md describes both.
 */
export const Route = createFileRoute("/api/display")({
	server: {
		handlers: {
			GET: async ({ request }) => {
				const asked = displayRequestSchema.safeParse(
					Object.fromEntries(new URL(request.url).searchParams),
				);
				if (!asked.success)
					return new Response(z.prettifyError(asked.error), { status: 400 });
				const { format, ...screen } = asked.data;
				const image = await readDisplayImage(screen);
				if (!image)
					return new Response("Too many new screen sizes at once", {
						status: 503,
						headers: { "Retry-After": "10" },
					});
				const headers = { ETag: image.etag, "Cache-Control": "no-cache" };
				if (request.headers.get("if-none-match") === image.etag)
					return new Response(null, { status: 304, headers });
				const body = format === "png" ? image.png : image.pixels;
				return new Response(new Uint8Array(body), {
					headers: {
						...headers,
						"Content-Type":
							format === "png" ? "image/png" : "application/octet-stream",
						"Content-Length": String(body.length),
					},
				});
			},
		},
	},
});
