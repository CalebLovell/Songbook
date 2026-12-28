// Shared by the browser and the server. The DSN isn't a secret: it only lets errors be sent.
export const DSN =
	"https://d33b6b46928a9f096ee4d1dd993fb0ef@o749062.ingest.us.sentry.io/4512677449039872";
export const TUNNEL = "/error-reports";

export const settings = {
	dsn: DSN,
	// The demo's answer to every change, which isn't a fault.
	ignoreErrors: ["This is a demo"],
	// Errors only: visitors' details stay out.
	dataCollection: {
		userInfo: false,
		cookies: false,
		httpHeaders: false,
		httpBodies: [],
	},
};
