import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";

/**
 * Captures the README's laptop screenshots from seeded data, some light and
 * some dark, at 100% zoom on a 1440×900 Retina screen:
 *
 *   npm run db:reset && npm run build && npm run screenshots
 *
 * It starts the production build on its own port with a throwaway config, so
 * the shared dev server is left alone and no real station name or coordinates
 * can reach an image: the sample sits at the Cornell Lab in Ithaca, the same
 * place the dev server uses. Settings is never captured.
 *
 * Each size signs in first with a throwaway password, so every recording
 * plays, and a stand-in `systemctl` reports the services running, so the
 * sidebar reads "Listening" as it does on a working station. When the seeded
 * days end before today, Timeline jumps to the last day with detections.
 */

const PORT = 5297;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const SERVER_ENTRY = path.resolve(".output/server/index.mjs");
const PASSWORD_CLI = path.resolve(".output/cli/set-password.mjs");
const OUTPUT_DIR = path.resolve("../.github/assets/screenshots");
const SAMPLE_CONFIG = [
	'SITE_NAME="Backyard Feeder"',
	"LATITUDE=42.4440",
	"LONGITUDE=-76.5019",
	'LOCATION_PLACE="Ithaca, NY"',
	"",
].join("\n");

const PAGES = [
	{ name: "today", path: "/today", theme: "light" },
	{ name: "timeline", path: "/timeline", theme: "dark" },
	{ name: "species", path: "/birds/northern-cardinal", theme: "light" },
	{ name: "birds", path: "/birds", theme: "light" },
	{ name: "learn", path: "/learn", theme: "dark" },
	{ name: "detections", path: "/detections", theme: "dark" },
] as const;

const THEMES = ["light", "dark"] as const;

async function waitForServer(server: ChildProcess) {
	for (let attempt = 0; attempt < 60; attempt += 1) {
		if (server.exitCode !== null) break;
		const up = await fetch(`${ORIGIN}/today`).then(
			(response) => response.ok,
			() => false,
		);
		if (up) return;
		await new Promise((resolve) => setTimeout(resolve, 500));
	}
	throw new Error("The production server didn't start.");
}

if (!existsSync(SERVER_ENTRY)) {
	throw new Error("No production build found. Run `npm run build` first.");
}

const configDir = await mkdtemp(path.join(tmpdir(), "songbook-screenshots-"));
const configFile = path.join(configDir, "birdnet.conf");
const authFile = path.join(configDir, "auth.conf");
const password = randomBytes(18).toString("base64url");
const binDir = path.join(configDir, "bin");
await writeFile(configFile, SAMPLE_CONFIG);
await mkdir(binDir);
await writeFile(path.join(binDir, "systemctl"), "#!/bin/sh\nexit 0\n");
await chmod(path.join(binDir, "systemctl"), 0o755);
execFileSync(process.execPath, [PASSWORD_CLI], {
	input: password,
	env: { ...process.env, BIRDNET_AUTH_CONF: authFile },
	stdio: ["pipe", "ignore", "inherit"],
});
await mkdir(OUTPUT_DIR, { recursive: true });

const server = spawn(process.execPath, [SERVER_ENTRY], {
	env: {
		...process.env,
		PORT: String(PORT),
		HOST: "127.0.0.1",
		BIRDNET_CONF: configFile,
		BIRDNET_DB_PATH: path.resolve("../station/scripts/birds.db"),
		BIRDNET_AUTH_CONF: authFile,
		PATH: `${binDir}${path.delimiter}${process.env.PATH}`,
	},
	stdio: "ignore",
});

const browser = await chromium.launch();
try {
	await waitForServer(server);
	for (const theme of THEMES) {
		const context = await browser.newContext({
			viewport: { width: 1440, height: 900 },
			deviceScaleFactor: 2,
			colorScheme: theme,
		});
		const page = await context.newPage();
		await page.goto(`${ORIGIN}/sign-in`);
		await page.locator("#station-password").fill(password);
		await page.getByRole("button", { name: "Sign in" }).click();
		await page.waitForURL(`${ORIGIN}/today`);
		for (const { name, path: route } of PAGES.filter(
			(entry) => entry.theme === theme,
		)) {
			const response = await page.goto(`${ORIGIN}${route}`);
			if (!response?.ok()) {
				throw new Error(`${route} answered ${response?.status()}`);
			}
			await page
				.waitForLoadState("networkidle", { timeout: 15_000 })
				.catch(() => {});
			const lastDay = page.getByRole("link", { name: "View last detections" });
			if (await lastDay.isVisible()) {
				await lastDay.click();
				await page.waitForURL(/date=/);
				await page
					.waitForLoadState("networkidle", { timeout: 15_000 })
					.catch(() => {});
			}
			await page.evaluate(() => document.fonts.ready);
			const file = path.join(OUTPUT_DIR, `${name}-${theme}.jpg`);
			await page.screenshot({
				path: file,
				type: "jpeg",
				quality: 80,
				animations: "disabled",
			});
			const { size: bytes } = await stat(file);
			console.log(`${path.basename(file)}: ${Math.round(bytes / 1024)} KB`);
		}
		await context.close();
	}
} finally {
	await browser.close();
	server.kill();
	await rm(configDir, { recursive: true, force: true });
}
