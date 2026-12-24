import { createIsomorphicFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";

import { publicOrigin } from "~/lib/csrf-origin.ts";
import { isDemo } from "~/lib/demo.server.ts";

/** Only the demo sits behind its host's proxy: a station refuses proxied
 * visits (visit-source.server.ts), so its forwarded headers mean nothing. */
export const behindTrustedProxy = createIsomorphicFn()
	.server(() => isDemo())
	.client(() => false);

export const stationOrigin = createIsomorphicFn()
	.server(() => publicOrigin(getRequest(), isDemo()))
	.client(() => window.location.origin);
