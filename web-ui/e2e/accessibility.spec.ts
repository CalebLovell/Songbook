import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

const PAGES = [
	"/today",
	"/timeline",
	"/birds",
	"/learn",
	"/detections",
	"/review",
	"/settings",
	"/filters",
	"/no-such-page",
];

async function settle(page: Page, path: string) {
	await page.goto(path);
	await page.waitForLoadState("networkidle");
	await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0);
}

async function birdProfilePath(page: Page) {
	await settle(page, "/birds");
	const href = await page
		.locator('main a[href^="/birds/"]')
		.first()
		.getAttribute("href");
	return href ?? "/birds";
}

async function expectNoAxeViolations(page: Page, path: string) {
	await settle(page, path);
	await expectNoViolations(page);
}

async function expectNoViolations(page: Page) {
	const { violations } = await new AxeBuilder({ page })
		.withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
		.exclude("[data-year-grid]")
		.analyze();
	expect(
		violations.map(({ id, nodes }) => `${id}: ${nodes[0]?.target}`),
		page.url(),
	).toEqual([]);
}

test.describe("axe", () => {
	for (const path of PAGES) {
		test(`${path} has no violations`, async ({ page }) => {
			await expectNoAxeViolations(page, path);
		});
	}

	test("a bird profile has no violations", async ({ page }) => {
		await expectNoAxeViolations(page, await birdProfilePath(page));
	});
});

test.describe("page navigation", () => {
	test("the first Tab offers a skip link that lands on the content", async ({
		page,
	}) => {
		await settle(page, "/birds");
		await page.keyboard.press("Tab");
		const skip = page.getByRole("link", { name: "Skip to main content" });
		await expect(skip).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(page.locator("main")).toBeFocused();
	});

	test("changing page moves focus to the content and announces it", async ({
		page,
	}) => {
		await settle(page, "/today");
		await page.locator('nav a[href^="/birds"]').first().focus();
		await page.keyboard.press("Enter");
		await expect(page).toHaveURL(/\/birds/);
		await expect(page.locator("main")).toBeFocused();
		await expect(page.locator("#live-announcer")).toContainText("All Birds");
	});

	test("scroll keys work before anything has focus", async ({ page }) => {
		await settle(page, "/birds");
		await page.keyboard.press("PageDown");
		await expect
			.poll(() =>
				page.evaluate(() => document.querySelector("main")?.scrollTop ?? 0),
			)
			.toBeGreaterThan(0);
	});

	test("an unknown address says so in its title", async ({ page }) => {
		await settle(page, "/no-such-page");
		await expect(page).toHaveTitle(/Page not found/);
	});
});

test.describe("confirmation dialogs", () => {
	test("hold focus, then give it back", async ({ page }) => {
		await settle(page, "/station");
		const opener = page.getByRole("button", { name: /restart the pi/i });
		await opener.focus();
		await page.keyboard.press("Enter");

		const dialog = page.getByRole("alertdialog");
		await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
		for (let press = 0; press < 6; press++) {
			await page.keyboard.press("Tab");
			await expect(dialog.locator(":focus")).toHaveCount(1);
		}

		await page.keyboard.press("Escape");
		await expect(dialog).toHaveCount(0);
		await expect(opener).toBeFocused();
	});
});

test.describe("mobile menu", () => {
	test.use({ viewport: { width: 390, height: 844 } });

	test("holds focus, then gives it back", async ({ page }) => {
		await settle(page, "/today");
		const opener = page.getByRole("button", { name: "Open navigation" });
		await opener.focus();
		await page.keyboard.press("Enter");

		const menu = page.getByRole("dialog", { name: "Navigation" });
		await expect(
			menu.getByRole("button", { name: "Close navigation" }),
		).toBeFocused();
		await expect(page.locator("[inert] main")).toHaveCount(1);

		await page.keyboard.press("Escape");
		await expect(opener).toBeFocused();
		await expect(page.locator("[inert] main")).toHaveCount(0);
	});
});

test.describe("Learn quiz", () => {
	const choices = (page: Page) =>
		page.locator("main fieldset").nth(1).locator("button");
	const button = (page: Page, name: RegExp | string) =>
		page.locator("main").getByRole("button", { name, exact: true });
	const next = (page: Page) => button(page, /^(Next bird|See your score)$/);

	async function start(page: Page) {
		await settle(page, "/learn");
		await expect(choices(page)).toHaveCount(4);
	}

	async function answerIndex(page: Page): Promise<number> {
		return page.evaluate(() => {
			const key = Object.keys(sessionStorage).find((name) =>
				name.startsWith("learn-game:"),
			);
			const { round, progress } = JSON.parse(
				sessionStorage.getItem(key ?? "") ?? "",
			);
			const question = round.questions[progress.index];
			return question.choices.findIndex(
				(choice: { sciName: string }) =>
					choice.sciName === question.answerSciName,
			);
		});
	}

	for (const width of [390, 1280]) {
		test(`a question and its verdict have no violations at ${width}px`, async ({
			page,
		}) => {
			await page.setViewportSize({ width, height: 800 });
			await start(page);
			await choices(page).nth(((await answerIndex(page)) + 1) % 4).click();
			await expectNoViolations(page);
			await button(page, "Check").click();
			await expect(page.getByText("Not quite")).toBeVisible();
			await expectNoViolations(page);
		});
	}

	test("typing a digit in the site search does not pick", async ({ page }) => {
		await start(page);
		await page.getByRole("combobox", { name: "Search the station" }).focus();
		await page.keyboard.type("1");
		await expect(choices(page).first()).toHaveAttribute(
			"aria-pressed",
			"false",
		);
	});

	test("a pick can change until Check, and Check needs one", async ({
		page,
	}) => {
		await start(page);
		await expect(button(page, "Check")).toBeDisabled();
		await choices(page).nth(0).click();
		await choices(page).nth(1).click();
		await expect(choices(page).nth(0)).toHaveAttribute("aria-pressed", "false");
		await expect(choices(page).nth(1)).toHaveAttribute("aria-pressed", "true");
		await expect(button(page, "Check")).toBeEnabled();
	});

	test("Enter on another control does not skip the bird", async ({ page }) => {
		await start(page);
		await choices(page).first().click();
		await button(page, "Check").click();
		await choices(page).first().focus();
		await page.keyboard.press("Enter");
		await expect(next(page)).toBeEnabled();
	});

	test("each tab keeps its own quiz, and a reload keeps it too", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1280, height: 800 });
		await start(page);
		const tab = (name: RegExp) => page.locator("main").getByRole("radio", { name });
		await tab(/^All/).click();
		await expect(tab(/^All/)).toBeChecked();
		await expect(choices(page)).toHaveCount(4);
		await choices(page).first().click();
		await button(page, "Check").click();
		await next(page).click();
		const second = page.getByRole("heading", { name: /^Bird 2 of/ });
		await expect(second).toBeVisible();
		await tab(/^Common/).click();
		await expect(page.getByRole("heading", { name: /^Bird 1 of/ })).toBeVisible();
		await tab(/^All/).click();
		await expect(second).toBeVisible();
		await page.reload();
		await expect(second).toBeVisible();
	});

	for (const width of [320, 390, 1280]) {
		test(`the footer keeps its size through Check at ${width}px`, async ({
			page,
		}) => {
			await page.setViewportSize({ width, height: 800 });
			await start(page);
			const footer = button(page, /^(Check|Next bird)$/).locator("..");
			// Measured inside the card, since reaching Check can scroll the page.
			const size = () =>
				footer.evaluate((bar) => {
					const { top, width, height } = bar.getBoundingClientRect();
					const card = bar.parentElement?.getBoundingClientRect();
					return [width, height, top - (card?.top ?? 0), card?.height];
				});
			const before = await size();
			await choices(page).nth(((await answerIndex(page)) + 1) % 4).click();
			expect(await size()).toEqual(before);
			await button(page, "Check").click();
			await expect(page.getByText("Not quite")).toBeVisible();
			expect(await size()).toEqual(before);
			await next(page).click();
			await expect(button(page, "Check")).toBeVisible();
			expect(await size()).toEqual(before);
		});
	}

	test("a quiz asks every bird once, by keyboard", async ({ page }) => {
		await start(page);
		const heading = page.getByRole("heading", { name: /^Bird \d+ of \d+$/ });
		const total = Number((await heading.textContent())?.split(" ").pop());
		expect(total).toBeGreaterThan(3);
		for (let bird = 1; bird <= total; bird++) {
			await expect(heading).toHaveText(`Bird ${bird} of ${total}`);
			const right = await answerIndex(page);
			await page.keyboard.press(String((bird === 1 ? (right + 1) % 4 : right) + 1));
			await expect(button(page, "Check")).toBeFocused();
			await page.keyboard.press("Enter");
			await expect(page.locator("#live-announcer")).toContainText(
				bird === 1 ? /Not the .+ That was the/ : /Correct/,
			);
			await expect(next(page)).toBeFocused();
			await expect(next(page)).toHaveText(
				bird === total ? "See your score" : "Next bird",
			);
			await page.keyboard.press("Enter");
			if (bird < total) {
				await expect(
					button(page, /^(Play the call|Pause)$/),
				).toBeFocused();
			}
		}
		await expect(
			page.getByRole("heading", { name: `${total - 1} of ${total} correct` }),
		).toBeVisible();
		await expect(
			page.getByRole("region", { name: "Round results" }),
		).toBeFocused();
	});
});

test.describe("tables", () => {
	test("headers report the sort, and rows can be skipped", async ({ page }) => {
		await settle(page, "/detections");
		await expect(page.getByRole("table", { name: "Detections" })).toBeVisible();
		await expect(
			page.getByRole("columnheader", { name: "Recorded" }),
		).toHaveAttribute("aria-sort", /ascending|descending/);

		await page.getByRole("link", { name: "Skip to table actions" }).focus();
		await page.keyboard.press("Enter");
		await page.keyboard.press("Tab");
		await expect(
			page.getByRole("navigation", { name: "Detections pages" }).locator(":focus"),
		).toHaveCount(1);
	});

	test("ticking a row announces the count and Enter reaches the actions", async ({
		page,
	}) => {
		await settle(page, "/detections");
		const box = page.locator("tbody input[type=checkbox]").first();
		await box.focus();
		await page.keyboard.press("Space");
		await expect(page.locator("#live-announcer")).toContainText("1 selected");
		await page.keyboard.press("Enter");
		await page.keyboard.press("Tab");
		await expect(
			page.getByRole("button", { name: "Clear selection" }),
		).toBeFocused();
	});
});

test.describe("focus visibility", () => {
	test.use({ viewport: { width: 390, height: 844 } });

	test("narrow sort menu and Add a species show the ring", async ({ page }) => {
		for (const [path, control] of [
			[
				"/detections",
				page.getByRole("combobox", { name: "Sort detections by" }),
			],
			[
				"/filters",
				page.getByRole("button", { name: "Add a species" }),
			],
		] as const) {
			await settle(page, path);
			await page.keyboard.press("Tab");
			await control.focus();
			await expect(control).toHaveCSS("outline-style", "solid");
		}
	});
});

test.describe("year grid", () => {
	test("is one tab stop, walked with arrow keys", async ({ page }) => {
		await settle(page, await birdProfilePath(page));
		const grid = page.locator("[data-year-grid]");
		await expect(grid.locator('a[tabindex="0"]')).toHaveCount(1);
		await grid.locator('a[tabindex="0"]').focus();
		const before = await page.evaluate(() =>
			document.activeElement?.getAttribute("href"),
		);
		await page.keyboard.press("Home");
		const first = await page.evaluate(() =>
			document.activeElement?.getAttribute("href"),
		);
		await page.keyboard.press("End");
		const last = await page.evaluate(() =>
			document.activeElement?.getAttribute("href"),
		);
		expect(first).not.toEqual(last);
		expect(before).toBeTruthy();
		await expect(grid.locator('a[aria-label*=": 0 detections"]')).toHaveCount(0);
	});
});

test.describe("reduced motion", () => {
	test.use({ reducedMotion: "reduce" });

	test("stops looping and entrance animation", async ({ page }) => {
		await settle(page, "/today");
		const durations = await page.evaluate(() =>
			["animate-live-pulse", "animate-rise-in", "animate-spin"].map((name) => {
				const probe = document.createElement("div");
				probe.className = name;
				document.body.append(probe);
				const seconds = Number.parseFloat(
					getComputedStyle(probe).animationDuration,
				);
				probe.remove();
				return seconds;
			}),
		);
		for (const seconds of durations) expect(seconds).toBeLessThan(0.01);
	});
});

test.describe("heat map", () => {
	test("gives screen readers a table of species by hour", async ({ page }) => {
		await settle(page, "/timeline?period=all");
		const table = page.getByRole("table", { name: /Species by hour/ });
		await expect(table).toHaveCount(1);
		await expect(table.getByRole("columnheader").first()).toHaveText("Species");
		await expect(page.locator('main [role="img"][aria-label*="—"]')).toHaveCount(
			0,
		);
	});
});
