import { expect, type Locator, type Page, test } from "@playwright/test";

/**
 * Every page loads in a real browser: no error boundary, no uncaught
 * exception, no console error, and a heading on screen. Run it after
 * `npm run db:reset` and again after `npm run db:reset:empty` -- the empty
 * station is where most past breakages hid. Set SMOKE_BASE_URL to run it
 * against an installed station instead of the dev server.
 */

const PAGES = [
	"/today",
	"/timeline",
	"/birds",
	"/learn",
	"/detections",
	"/review",
	"/settings",
	"/filters",
	"/station",
];

function collectErrors(page: Page) {
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
	page.on("console", (message) => {
		// Failed requests are judged by the response handler below instead.
		if (message.type() !== "error") return;
		if (message.text().startsWith("Failed to load resource")) return;
		errors.push(`console: ${message.text()}`);
	});
	page.on("response", (response) => {
		// A clip that is no longer on disk is normal: the station purges old
		// recordings, and the seed only writes one clip per species.
		if (response.status() < 400) return;
		if (new URL(response.url()).pathname.startsWith("/api/audio/")) return;
		errors.push(`${response.status()}: ${response.url()}`);
	});
	return errors;
}

async function expectPageLoads(page: Page, path: string) {
	const errors = collectErrors(page);
	const response = await page.goto(path);
	expect(response?.status(), `${path} status`).toBeLessThan(400);
	await page.waitForLoadState("networkidle");

	await expect(page.getByRole("heading").first()).toBeVisible();
	await expect(page.locator("[data-status-page]")).toHaveCount(0);
	await expect(page).not.toHaveTitle(/(Error|Page not found)$/);
	expect(errors, `${path} errors`).toEqual([]);
}

for (const path of PAGES) {
	test(`${path} loads`, async ({ page }) => {
		await expectPageLoads(page, path);
	});
}

test("a bird profile loads", async ({ page }) => {
	await page.goto("/birds");
	await page.waitForLoadState("networkidle");
	const profile = page.locator('main a[href^="/birds/"]').first();
	test.skip((await profile.count()) === 0, "station has no birds yet");
	const href = await profile.getAttribute("href");
	await expectPageLoads(page, href ?? "/birds");
});

test("the root address redirects to the live page", async ({ page }) => {
	await expectPageLoads(page, "/");
	await expect(page).toHaveURL(/\/today/);
});

test("an unknown address gets the not-found card", async ({ page }) => {
	await page.goto("/no-such-page");
	await expect(page.locator('[data-status-page="missing"]')).toBeVisible();
});

test("a visit forwarded from the internet is refused", async ({ request }) => {
	const forwarded = await request.get("/today", {
		headers: { "x-forwarded-for": "203.0.113.9" },
	});
	expect(forwarded.status()).toBe(403);
	expect((await request.get("/today")).status()).toBe(200);
});

test("another website can't upload a backup to restore", async ({ request }) => {
	const response = await request.post("/api/data/restore", {
		headers: { origin: "http://evil.example" },
		data: "not a backup",
	});
	expect(response.status()).toBe(403);
});

test("tuning detection fits a small phone, with Save in reach", async ({
	page,
}) => {
	await page.setViewportSize({ width: 375, height: 500 });
	await page.goto("/station");
	await page.getByRole("button", { name: "Tune detection" }).click();
	const dialog = page.getByRole("dialog");
	await expect(dialog.getByRole("heading", { name: "Detection" })).toBeInViewport({
		ratio: 1,
	});
	await expect(dialog.getByRole("button", { name: "Save" })).toBeInViewport({
		ratio: 1,
	});
	const lastField = dialog.getByRole("spinbutton", {
		name: "Privacy threshold",
	});
	await dialog.getByText("Analysis overlap", { exact: true }).hover();
	await page.mouse.wheel(0, 500);
	await expect(lastField).toBeInViewport({ ratio: 1 });
});

test.describe("on a small phone", () => {
	test.use({ viewport: { width: 375, height: 553 } });

	test("a ticked detection can be deleted without scrolling", async ({
		page,
	}) => {
		await page.goto("/detections");
		await page.locator("tbody input[type=checkbox]").first().click();
		await expect(
			page.getByRole("button", { name: "Delete 1 selected detection" }),
		).toBeInViewport({ ratio: 1 });
		await page.keyboard.press("Enter");
		await page.keyboard.press("Tab");
		await expect(
			page.getByRole("button", { name: "Clear selection" }),
		).toBeFocused();
	});

	test("a picked date range is never cut off", async ({ page }) => {
		await page.goto("/detections?from=2026-11-20&to=2026-12-20");
		for (const date of ["Nov 20, 2026", "Dec 20, 2026"]) {
			const text = page
				.getByRole("group", { name: "Date range" })
				.getByText(date);
			await expect(text).toBeVisible();
			expect(
				await text.evaluate((el) => el.scrollWidth - el.clientWidth),
			).toBeLessThanOrEqual(0);
		}
	});
});

test("an upright iPad mini shows whole bird names in Detections", async ({
	page,
}) => {
	await page.setViewportSize({ width: 744, height: 1050 });
	await page.goto("/detections");
	const rows = page.locator("tbody tr");
	await expect(rows.first().getByRole("checkbox")).toBeVisible();
	await expect(page.locator("main [aria-busy=true]")).toHaveCount(0);
	const names = rows.locator("td:nth-child(3) .truncate:visible");
	expect(await names.count()).toBeGreaterThan(0);
	const cut = await names.evaluateAll((all) =>
		all
			.filter((name) => name.scrollWidth > name.clientWidth)
			.map((name) => name.textContent),
	);
	expect(cut).toEqual([]);
});

test("on a very wide screen Today's Activity card stays the widest", async ({
	page,
}) => {
	await page.setViewportSize({ width: 3840, height: 1600 });
	await page.goto("/today");
	// The loading cards are swapped out, so measuring one can find it gone.
	await expect(page.locator("main [aria-busy=true]")).toHaveCount(0);
	const activity = page
		.getByRole("main")
		.locator("section", { has: page.getByRole("heading", { name: "Activity" }) })
		.first();
	const visits = page
		.getByRole("main")
		.locator("section", {
			has: page.getByRole("heading", { name: "Visit log" }),
		})
		.first();
	await expect(activity).toBeVisible();
	await expect(visits).toBeVisible();
	const width = (card: Locator) =>
		card.boundingBox().then((box) => box?.width ?? 0);
	await expect(async () => {
		expect(await width(activity)).toBeGreaterThan(await width(visits));
		expect(await width(visits)).toBeGreaterThan(0);
	}).toPass({ timeout: 10_000 });
});
