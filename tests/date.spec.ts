import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { command, isNoise } from "./browsers.ts";

const row = (page: Page, id: string) => page.locator(`[data-chat="${id}"]`);
const log = (page: Page) => page.getByRole("log");
const dialog = (page: Page) => page.getByRole("dialog", { name: "Go to a date" });
const field = (page: Page) => dialog(page).getByLabel("Show the messages from");
const found = (page: Page) => log(page).locator("[data-found]");
/** How a date field names the day this many days ago, by the clock of the page. */
const daysAgo = (page: Page, days: number) =>
    page.evaluate((n) => {
        const d = new Date();
        d.setDate(d.getDate() - n);
        const two = (x: number) => String(x).padStart(2, "0");
        return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
    }, days);

let problems: string[];
test.beforeEach(async ({ page }) => {
    problems = [];
    page.on("console", (m) => m.type() === "error" && !isNoise(m.text()) && problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(e.message));
    await page.goto("/?demo");
    await expect(row(page, "studio")).toBeVisible();
});
test.afterEach(() => expect(problems).toEqual([]));

test("goes to the first message of a day by keyboard, and Back returns", async ({ page }) => {
    await row(page, "family").click();
    const newest = log(page).locator("[data-msg]").last();
    await expect(newest).toBeInViewport();
    await log(page).focus();
    await page.keyboard.press("g");
    await expect(field(page)).toBeFocused();
    expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id)).toEqual([]);
    await field(page).fill(await daysAgo(page, 2));
    await page.keyboard.press("Enter");
    await expect(dialog(page)).toHaveCount(0);
    await expect(found(page)).toBeInViewport();
    await expect(found(page)).toBeFocused();
    await expect(log(page).getByRole("status")).toHaveCount(0);
    // The first of its day, so it stands under the name of the day.
    await expect(found(page).getByRole("heading")).toBeVisible();
    await page.goBack();
    await expect(newest).toBeInViewport();
    await expect(found(page)).toHaveCount(0);
});

test("says so when the chat doesn't reach that far, in a merged chat too", async ({ page }) => {
    await row(page, "merged-nadia").click();
    await command(page, "k");
    await page.getByRole("combobox").fill("go to a date");
    await page.getByRole("option", { name: "Go to a date: Nadia Haddad" }).click();
    await field(page).fill(await daysAgo(page, 2000));
    await dialog(page).getByRole("button", { name: "Go" }).click();
    await expect(page.getByText(/^Beeper has no messages from before .+ in this chat\.$/)).toBeVisible();
    await expect(found(page)).toBeInViewport();
    await expect(log(page).getByText("Start of this chat")).toBeAttached();
    await expect(log(page).locator("[data-msg]").first()).toHaveAttribute("data-found", "true");
});

test("the browser's own field refuses a day that is still to come, and Escape changes nothing", async ({ page }) => {
    await row(page, "studio").click();
    const newest = log(page).locator("[data-msg]").last();
    await page.getByRole("button", { name: "More for this chat" }).click();
    await page.getByRole("menuitem", { name: "Go to a date" }).click();
    await field(page).fill(await daysAgo(page, -2));
    await dialog(page).getByRole("button", { name: "Go" }).click();
    await expect(dialog(page)).toBeVisible();
    expect(await field(page).evaluate((e) => (e as HTMLInputElement).validity.rangeOverflow)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await expect(newest).toBeInViewport();
});

test("another chat calls it off", async ({ page }) => {
    await row(page, "family").click();
    await page.keyboard.press("g");
    await field(page).fill(await daysAgo(page, 2000));
    await page.keyboard.press("Enter");
    await row(page, "studio").click();
    await expect(page.getByRole("main").getByRole("heading", { level: 2 })).toHaveText("Studio move");
    await row(page, "family").click();
    await expect(log(page).locator("[data-msg]").last()).toBeInViewport();
    await expect(log(page).getByRole("status")).toHaveCount(0);
    await expect(found(page)).toHaveCount(0);
});
