import { isNotFound, isRedirect } from "@tanstack/react-router";
import {
	createCsrfMiddleware,
	createMiddleware,
	createStart,
} from "@tanstack/react-start";
import { toast } from "~/components/ui/toaster.tsx";
import { isUnauthorizedError } from "~/lib/auth.ts";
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

const securityHeaders = createMiddleware({ type: "request" }).server(
	async ({ request, next }) => {
		const cspNonce = crypto.randomUUID();
		const result = await next({ context: { cspNonce } });
		const headers = new Headers(result.response.headers);
		headers.set("X-Frame-Options", "DENY");
		headers.set(
			"Content-Security-Policy",
			contentSecurityPolicy({ nonce: cspNonce, dev: import.meta.env.DEV }),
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

const csrf = createCsrfMiddleware({
	filter: (ctx) => ctx.handlerType === "serverFn",
	origin: (origin, { request }) =>
		isStationOrigin(origin, request, Boolean(process.env.WEB_UI_TRUSTED_PROXY)),
});

const logFailures = createMiddleware({ type: "function" }).server(
	async ({ next }) => {
		try {
			return await next();
		} catch (error) {
			if (
				!isUnauthorizedError(error) &&
				!isRedirect(error) &&
				!isNotFound(error)
			) {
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
			const reading = request.method === "GET" || request.method === "HEAD";
			if (!reading || pathname.startsWith("/api/data/backup")) {
				return new Response(DEMO_READ_ONLY_MESSAGE, { status: 403 });
			}
		}
		return next();
	},
);

export const startInstance = createStart(() => ({
	requestMiddleware: [securityHeaders, csrf, demoReadOnlyRoutes],
	functionMiddleware: [demoReadOnly, logFailures],
}));
