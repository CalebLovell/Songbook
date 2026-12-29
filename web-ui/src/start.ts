import { isNotFound, isRedirect } from "@tanstack/react-router";
import {
	createCsrfMiddleware,
	createMiddleware,
	createStart,
} from "@tanstack/react-start";
import { getRequestIP } from "@tanstack/react-start/server";
import { toast } from "~/components/ui/toaster.tsx";
import {
	contentSecurityPolicy,
	PERMISSIONS_POLICY,
} from "~/lib/content-security-policy.ts";
import { isStationOrigin } from "~/lib/csrf-origin.ts";
import { isDemo } from "~/lib/demo.server.ts";
import {
	DEMO_READ_ONLY_MESSAGE,
	isDemoRefusal,
	noteDemoRefusal,
} from "~/lib/demo.ts";
import { stationName } from "~/lib/station-address.server.ts";
import { behindTrustedProxy } from "~/lib/station-origin.ts";
import { isLocalVisit } from "~/lib/visit-source.server.ts";

const securityHeaders = createMiddleware({ type: "request" }).server(
	async ({ request, next }) => {
		const cspNonce = crypto.randomUUID();
		const result = await next({ context: { cspNonce } });
		const headers = new Headers(result.response.headers);
		headers.set("X-Frame-Options", "DENY");
		headers.set(
			"Content-Security-Policy",
			contentSecurityPolicy({
				nonce: cspNonce,
				name: stationName(),
				dev: import.meta.env.DEV,
			}),
		);
		headers.set("Permissions-Policy", PERMISSIONS_POLICY);
		headers.set("X-Content-Type-Options", "nosniff");
		headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
		const https =
			request.headers.get("x-forwarded-proto") === "https" ||
			new URL(request.url).protocol === "https:";
		if (https) {
			headers.set("Strict-Transport-Security", "max-age=31536000");
		}
		return {
			...result,
			response: new Response(result.response.body, {
				status: result.response.status,
				statusText: result.response.statusText,
				headers,
			}),
		};
	},
);

const NOT_LOCAL_MESSAGE =
	"This station only opens on its own network, at http://songbook.local or its IP address.\n";

// Nothing on a station asks for a password, so it never answers the internet.
// The demo is public on purpose, and read-only.
const localOnly = createMiddleware({ type: "request" }).server(
	async ({ request, next }) => {
		if (!isDemo() && !isLocalVisit(request.headers, getRequestIP())) {
			return new Response(NOT_LOCAL_MESSAGE, {
				status: 403,
				headers: {
					"Content-Type": "text/plain; charset=utf-8",
					"Cache-Control": "no-store",
				},
			});
		}
		return next();
	},
);

const isRead = (request: Request) =>
	request.method === "GET" || request.method === "HEAD";

// Other websites can't send the station commands: every server function, and
// every API route that changes something, only answers the station's own pages.
const csrf = createCsrfMiddleware({
	filter: ({ handlerType, request }) =>
		handlerType === "serverFn" || !isRead(request),
	origin: (origin, { request }) =>
		isStationOrigin(origin, request, behindTrustedProxy()),
});

const logFailures = createMiddleware({ type: "function" }).server(
	async ({ next }) => {
		try {
			return await next();
		} catch (error) {
			if (!isRedirect(error) && !isNotFound(error)) {
				console.error("[server] a server function failed:", error);
			}
			throw error;
		}
	},
);

// The demo station can't be changed: every server function that changes
// something is a POST, and so is every API route that does, bar the backup
// download (which writes a snapshot first).
const demoReadOnly = createMiddleware({ type: "function" })
	.client(async ({ next }) => {
		try {
			return await next();
		} catch (error) {
			if (isDemoRefusal(error)) {
				noteDemoRefusal();
				toast.info(DEMO_READ_ONLY_MESSAGE, { id: "demo-read-only" });
			}
			throw error;
		}
	})
	.server(async ({ method, next }) => {
		if (method === "POST" && isDemo()) throw new Error(DEMO_READ_ONLY_MESSAGE);
		return next();
	});

const demoReadOnlyRoutes = createMiddleware({ type: "request" }).server(
	async ({ request, handlerType, next }) => {
		if (isDemo() && handlerType === "router") {
			const { pathname } = new URL(request.url);
			if (!isRead(request) || pathname.startsWith("/api/data/backup")) {
				return new Response(DEMO_READ_ONLY_MESSAGE, { status: 403 });
			}
		}
		return next();
	},
);

export const startInstance = createStart(() => ({
	requestMiddleware: [securityHeaders, localOnly, csrf, demoReadOnlyRoutes],
	functionMiddleware: [demoReadOnly, logFailures],
}));
