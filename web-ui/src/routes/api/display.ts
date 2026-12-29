import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { readDisplayImage } from "~/lib/display.server.ts";
import { displayRequestSchema } from "~/lib/display-request.ts";
import {
	placeFrom,
	placeName,
	swipedTo,
	touched,
} from "~/lib/display-screens.ts";
import { stationName } from "~/lib/station-address.server.ts";

/** The ETags a board says it keeps: `If-None-Match` may list several. */
const kept = (request: Request) =>
	(request.headers.get("if-none-match") ?? "")
		.split(",")
		.map((tag) => tag.trim().replace(/^W\//, ""));

const busy = () =>
	new Response("Too many new screen sizes at once", {
		status: 503,
		headers: { "Retry-After": "10" },
	});

/**
 * The day's birds as a picture, for small Wi-Fi screens. The
 * screen says how big it is and gets the day's birds drawn to fit:
 * `/api/display?width=800&height=480&colors=ink&format=raw`. `raw` is bare
 * pixels for a board to copy to its screen; `deflate` is the same, raw-deflated,
 * for a board that would rather not wait for all of them.
 *
 * A touch screen also says where it is (`place`, as the last answer named it)
 * and what was touched (`touch=tap.120.300`, `left`, `right`, `up`, `down`, or
 * `next`, `previous` or `home` for a button), and gets the screen that leads to. The answer names its place and
 * where a swipe either way would go, so the board can fetch those ahead. A
 * board lists every picture it keeps in If-None-Match, so a touch that leads
 * to one of them answers 304 and the board shows its own copy.
 * docs/DISPLAYS.md describes all of it.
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
				const { format, place: from, touch, ...screen } = asked.data;
				let place = placeFrom(from);
				if (touch) {
					const shown = await readDisplayImage(screen, place);
					if (!shown) return busy();
					place = shown.alone
						? shown.place
						: touched(shown.place, touch, shown);
				}
				const image = await readDisplayImage(screen, place);
				if (!image) return busy();
				const headers = {
					ETag: image.etag,
					"Cache-Control": "no-cache",
					// What to look for if the router changes the station's number.
					"X-Station-Name": stationName(),
					"X-Display-Place": placeName(image.place),
					// A message names itself either side, so a swipe stays put.
					"X-Display-Left": placeName(
						image.alone ? image.place : swipedTo(image.place, "left"),
					),
					"X-Display-Right": placeName(
						image.alone ? image.place : swipedTo(image.place, "right"),
					),
				};
				if (kept(request).includes(image.etag))
					return new Response(null, { status: 304, headers });
				const body =
					format === "png"
						? image.png()
						: format === "deflate"
							? image.deflated
							: image.pixels();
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
