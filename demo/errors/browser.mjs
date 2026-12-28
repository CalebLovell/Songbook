import { captureConsoleIntegration, init } from "@sentry/browser";
import { settings, TUNNEL } from "./settings.mjs";

init({
	...settings,
	// Ad blockers drop requests to sentry.io, so reports go through the demo's own server.
	tunnel: TUNNEL,
	integrations: (defaults) => [
		// Would send a request on every visit, not just on errors.
		...defaults.filter(({ name }) => name !== "BrowserSession"),
		// The pages' error screens catch an error before Sentry sees it, but React logs it.
		captureConsoleIntegration({ levels: ["error"] }),
	],
});
