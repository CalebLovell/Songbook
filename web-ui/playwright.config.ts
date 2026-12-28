import { defineConfig, devices } from "@playwright/test";

/**
 * Browser smoke test: every page loads in a real browser without an error.
 * It runs against the shared dev server on the fixed port (see AGENTS.md),
 * reusing it when it is already up rather than starting a second one, or
 * against an installed station when SMOKE_BASE_URL names one.
 */
const station = process.env.SMOKE_BASE_URL;

export default defineConfig({
	testDir: "./e2e",
	fullyParallel: false,
	workers: 1,
	// A shared GitHub runner can stall long enough to miss a timeout once.
	retries: process.env.CI ? 1 : 0,
	reporter: "list",
	timeout: 60_000,
	use: {
		baseURL: station ?? "http://localhost:5199",
	},
	// Safari's and Firefox's engines run once a month (monthly.yml).
	projects: [
		{ name: "chromium", use: devices["Desktop Chrome"] },
		...(process.env.ALL_BROWSERS === "true"
			? [
					{ name: "webkit", use: devices["Desktop Safari"] },
					{ name: "firefox", use: devices["Desktop Firefox"] },
				]
			: []),
	],
	webServer: station
		? undefined
		: {
				command: "npm run dev -- --port 5199 --strictPort",
				url: "http://localhost:5199/today",
				reuseExistingServer: true,
				timeout: 120_000,
			},
});
