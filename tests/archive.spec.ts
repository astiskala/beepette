import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { isNoise } from "./browsers.ts";

const row = (page: Page, id: string) => page.locator(`[data-chat="${id}"]`);
const quiet = (page: Page) => page.getByRole("combobox", { name: "Read chats with nothing new" });
const answered = (page: Page) => page.getByRole("combobox", { name: "Chats where you wrote last" });
const question = (page: Page) => page.getByRole("alert").filter({ hasText: "will be archived now" });
const settings = (page: Page) => page.getByRole("button", { name: "Settings", exact: true }).click();
const close = (page: Page) => page.getByRole("button", { name: "Close", exact: true }).click();
/** Invented chats that are days old. The first is less than three. */
const [RECENT, OLD] = ["gen-0", "gen-5"];

let problems: string[];
test.beforeEach(async ({ page }) => {
    problems = [];
    page.on("console", (m) => m.type() === "error" && !isNoise(m.text()) && problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(e.message));
    await page.clock.install();
    await page.goto("/?demo");
    await expect(row(page, OLD)).toBeVisible();
});
test.afterEach(() => expect(problems).toEqual([]));

test("archives nothing by itself until it is turned on", async ({ page }) => {
    await page.clock.runFor("05:00");
    await expect(row(page, OLD)).toBeVisible();
    await settings(page);
    await expect(quiet(page)).toHaveValue("0");
    await expect(answered(page)).toHaveValue("0");
});

test("asks before it clears out the inbox, and does nothing when cancelled", async ({ page }) => {
    await settings(page);
    await quiet(page).selectOption("After 3 days");
    await expect(question(page)).toContainText(/^\d+ chats in your inbox/);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await question(page).getByRole("button", { name: "Cancel" }).click();
    await expect(question(page)).toHaveCount(0);
    await expect(quiet(page)).toHaveValue("0");
    // Closing the settings with the question open is no answer either.
    await quiet(page).selectOption("After 3 days");
    await close(page);
    await page.clock.runFor("02:00");
    await expect(row(page, OLD)).toBeVisible();
});

test("archives old chats, and keeps newer, pinned and returned ones", async ({ page }) => {
    await settings(page);
    await quiet(page).selectOption("After 3 days");
    await question(page).getByRole("button", { name: "Turn on" }).click();
    await expect(quiet(page)).toBeFocused();
    await close(page);
    await page.clock.runFor("00:10");
    await expect(row(page, OLD)).toHaveCount(0);
    for (const id of [RECENT, "studio", "family"]) await expect(row(page, id)).toBeVisible();

    await page.getByRole("button", { name: "Archive", exact: true }).click();
    await row(page, OLD).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Move to inbox" }).click();
    await page.getByRole("button", { name: /^Inbox/ }).click();
    await page.clock.runFor("10:00");
    await expect(row(page, OLD)).toBeVisible();
});

test("remembers the rule, and turns off without a question", async ({ page }) => {
    await settings(page);
    await quiet(page).selectOption("After 1 week");
    await question(page).getByRole("button", { name: "Turn on" }).click();
    await page.reload();
    await settings(page);
    await expect(quiet(page)).toHaveValue(String(7 * 86_400_000));
    await quiet(page).selectOption("Never");
    await expect(question(page)).toHaveCount(0);
    await close(page);
    await page.clock.runFor("02:00");
    await expect(row(page, OLD)).toBeVisible();
});

test("archives a chat some time after the person answered it, once it is closed", async ({ page }) => {
    const chat = row(page, RECENT);
    await chat.click();
    await page.getByRole("textbox", { name: /^Message / }).fill("Sorted, thanks");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("log").getByText("Sorted, thanks")).toBeVisible();
    await settings(page);
    await answered(page).selectOption("After 10 minutes");
    await question(page).getByRole("button", { name: "Turn on" }).click();
    await close(page);
    await page.clock.runFor("15:00");
    await expect(chat).toBeVisible();
    await row(page, "studio").click();
    await page.clock.runFor("02:00");
    await expect(chat).toHaveCount(0);
});
