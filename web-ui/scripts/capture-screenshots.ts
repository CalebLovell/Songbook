import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { chromium, type Page } from "@playwright/test";

/**
 * Captures the README's screenshots from seeded data, in light mode, as a
 * 1920×1080 laptop screen shows them at 100% zoom, plus two Share cards: a
 * light Top Birds day and a dark Highlights month:
 *
 *   npm run db:reset && npm run build && npm run screenshots
 *
 * It starts the production build on its own port with a throwaway config, so
 * the shared dev server is left alone and no real station name or coordinates
 * can reach an image: the sample sits at the Cornell Lab in Ithaca, the same
 * place the dev server uses. Settings is never captured.
 *
 * It signs in first with a throwaway password, so every recording plays, and
 * a stand-in `systemctl` reports the services running, so the sidebar reads
 * "Listening" as it does on a working station. Timeline shows the sample's
 * day with the most species, so the page is full.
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

// The dev data folder that `npm run db:reset` seeds.
const DATA_DIR = path.resolve("../station/dev/data");

const db = new DatabaseSync(path.join(DATA_DIR, "songbook.db"), {
	readOnly: true,
});
const { Date: busiestDay } = db
	.prepare(
		"SELECT Date FROM detections GROUP BY Date ORDER BY COUNT(DISTINCT Com_Name) DESC LIMIT 1",
	)
	.get() as { Date: string };
db.close();

const PAGES = [
	{ name: "timeline", path: `/timeline?date=${busiestDay}&view=collage` },
	{ name: "timeline-list", path: `/timeline?date=${busiestDay}&view=list` },
	{ name: "species", path: "/birds/northern-cardinal" },
	{ name: "birds", path: "/birds" },
	{ name: "detections", path: "/detections" },
];

const SHARE_CARDS = [
	{
		name: "share",
		path: `/timeline?date=${busiestDay}&view=collage`,
		kind: "Top Birds",
	},
	{
		name: "share-month-dark",
		path: `/timeline?period=month&date=${busiestDay.slice(0, 7)}`,
		kind: "Highlights",
	},
];

async function captureShareCard(
	page: Page,
	{ name, path: route, kind }: (typeof SHARE_CARDS)[number],
) {
	await page.goto(`${ORIGIN}${route}`);
	await page.getByRole("button", { name: "Share" }).first().click();
	await page.getByRole("radio", { name: kind }).click();
	await page.waitForFunction(() =>
		[
			...document.querySelectorAll<HTMLImageElement>(
				"[data-testid=share-image-preview] img",
			),
		].some((image) => image.checkVisibility() && image.naturalWidth > 0),
	);
	const jpegBase64 = await page.evaluate(() => {
		const image = [
			...document.querySelectorAll<HTMLImageElement>(
				"[data-testid=share-image-preview] img",
			),
		].find((candidate) => candidate.checkVisibility());
		if (!image) throw new Error("The share image didn't draw.");
		const canvas = document.createElement("canvas");
		canvas.width = image.naturalWidth;
		canvas.height = image.naturalHeight;
		canvas.getContext("2d")?.drawImage(image, 0, 0);
		return canvas.toDataURL("image/jpeg", 0.85).split(",")[1];
	});
	const file = path.join(OUTPUT_DIR, `${name}.jpg`);
	await writeFile(file, Buffer.from(jpegBase64, "base64"));
	const { size: bytes } = await stat(file);
	console.log(`${name}.jpg: ${Math.round(bytes / 1024)} KB`);
}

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
const configFile = path.join(configDir, "songbook.conf");
const authFile = path.join(configDir, "auth.conf");
const password = randomBytes(18).toString("base64url");
const binDir = path.join(configDir, "bin");
await writeFile(configFile, SAMPLE_CONFIG);
await mkdir(binDir);
await writeFile(path.join(binDir, "systemctl"), "#!/bin/sh\nexit 0\n");
await chmod(path.join(binDir, "systemctl"), 0o755);
execFileSync(process.execPath, [PASSWORD_CLI], {
	input: password,
	env: { ...process.env, SONGBOOK_AUTH_CONF: authFile },
	stdio: ["pipe", "ignore", "inherit"],
});
await mkdir(OUTPUT_DIR, { recursive: true });

const server = spawn(process.execPath, [SERVER_ENTRY], {
	env: {
		...process.env,
		PORT: String(PORT),
		HOST: "127.0.0.1",
		SONGBOOK_CONF: configFile,
		SONGBOOK_DATA_DIR: DATA_DIR,
		SONGBOOK_AUTH_CONF: authFile,
		PATH: `${binDir}${path.delimiter}${process.env.PATH}`,
	},
	stdio: "ignore",
});

const browser = await chromium.launch();
try {
	await waitForServer(server);
	const context = await browser.newContext({
		viewport: { width: 1920, height: 1080 },
		colorScheme: "light",
	});
	const page = await context.newPage();
	await page.goto(`${ORIGIN}/sign-in`);
	await page.locator("#station-password").fill(password);
	await page.getByRole("button", { name: "Sign in" }).click();
	await page.waitForURL(`${ORIGIN}/today`);
	for (const { name, path: route } of PAGES) {
		const response = await page.goto(`${ORIGIN}${route}`);
		if (!response?.ok()) {
			throw new Error(`${route} answered ${response?.status()}`);
		}
		await page
			.waitForLoadState("networkidle", { timeout: 15_000 })
			.catch(() => {});
		await page.evaluate(() => document.fonts.ready);
		const file = path.join(OUTPUT_DIR, `${name}.jpg`);
		await page.screenshot({
			path: file,
			type: "jpeg",
			quality: 85,
			animations: "disabled",
		});
		const { size: bytes } = await stat(file);
		console.log(`${path.basename(file)}: ${Math.round(bytes / 1024)} KB`);
	}
	await captureShareCard(page, SHARE_CARDS[0]);
	const darkContext = await browser.newContext({
		viewport: { width: 1920, height: 1080 },
		colorScheme: "dark",
		storageState: await context.storageState(),
	});
	await captureShareCard(await darkContext.newPage(), SHARE_CARDS[1]);
} finally {
	await browser.close();
	server.kill();
	await rm(configDir, { recursive: true, force: true });
}
