// Loaded first by the demo's front door and by the web UI behind it. Railway sets
// the variable, so a copy running elsewhere reports nothing.
import {
	captureConsoleIntegration,
	contextLinesIntegration,
	dedupeIntegration,
	eventFiltersIntegration,
	init,
	linkedErrorsIntegration,
	onUncaughtExceptionIntegration,
	onUnhandledRejectionIntegration,
} from "@sentry/node";
import { settings } from "./settings.mjs";

if (process.env.RAILWAY_ENVIRONMENT_NAME) {
	init({
		...settings,
		dsn: process.env.SENTRY_DSN ?? settings.dsn,
		enableOpenTelemetrySetup: false,
		// Only what catches errors: the rest traces requests, which would slow the pages down.
		defaultIntegrations: false,
		// Node's note, on every start, that its SQLite is new.
		ignoreErrors: [...settings.ignoreErrors, "ExperimentalWarning"],
		integrations: [
			eventFiltersIntegration(),
			dedupeIntegration(),
			linkedErrorsIntegration(),
			contextLinesIntegration(),
			onUncaughtExceptionIntegration(),
			onUnhandledRejectionIntegration(),
			captureConsoleIntegration({ levels: ["error"] }),
		],
	});
}
