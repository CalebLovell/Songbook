import { createFileRoute } from "@tanstack/react-router";

import { stationIdentity } from "~/lib/station-address.server.ts";
import { isLocalHost } from "~/lib/visit-source.server.ts";

/** An origin on the home network, such as the station opened by its number. */
function localOrigin(request: Request) {
	const origin = request.headers.get("origin");
	if (!origin || !URL.canParse(origin)) return null;
	return isLocalHost(new URL(origin).host) ? origin : null;
}

/**
 * Which station this is. A page opened by number asks the station's name for
 * it, to learn whether the name works on that device, and a Wi-Fi screen
 * that lost its station asks around the network.
 */
export const Route = createFileRoute("/api/address")({
	server: {
		handlers: {
			GET: ({ request }) => {
				const origin = localOrigin(request);
				const body = JSON.stringify(stationIdentity());
				return new Response(body, {
					headers: {
						"Content-Type": "application/json",
						"Content-Length": String(body.length),
						"Cache-Control": "no-store",
						Vary: "Origin",
						...(origin ? { "Access-Control-Allow-Origin": origin } : {}),
					},
				});
			},
		},
	},
});
