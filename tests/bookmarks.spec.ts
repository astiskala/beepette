import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { command, isNoise } from "./browsers.ts";

const log = (page: Page) => page.getByRole("log");
const message = (page: Page, text: string) => log(page).locator("[data-msg]", { hasText: text });
const item = (page: Page, name: string) => page.getByRole("menuitem", { name, exact: true });
const dialog = (page: Page) => page.getByRole("dialog", { name: "Search messages" });
const hits = (page: Page) => page.getByRole("listbox", { name: "Results" }).getByRole("option");
const status = (page: Page) => dialog(page).getByRole("status");

async function mark(page: Page, text: string): Promise<void> {
    await log(page).getByText(text).click({ button: "right" });
    await item(page, "Bookmark").click();
    await expect(message(page, text).getByLabel("Bookmarked")).toBeVisible();
}
/** Opens the bookmarks as someone at the keyboard would. */
async function list(page: Page): Promise<void> {
    await command(page, "k");
    await page.keyboard.type("bookmarks");
    await expect(page.getByRole("option", { name: "Bookmarks", exact: true })).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect(dialog(page)).toBeVisible();
}

let problems: string[];
test.beforeEach(async ({ page }) => {
    problems = [];
    page.on("console", (m) => m.type() === "error" && !isNoise(m.text()) && problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(e.message));
    await page.goto("/?demo");
    await page.locator('[data-chat="family"]').click();
    await expect(log(page)).toBeVisible();
});
test.afterEach(() => expect(problems).toEqual([]));

test("bookmarks a message, finds it from another chat, and takes the bookmark off", async ({ page }) => {
    await list(page);
    await expect(status(page)).toContainText("No bookmarks yet.");
    await page.keyboard.press("Escape");
    await mark(page, "Not me, I did the last two");
    await mark(page, "Who's cooking this week?");
    await page.locator("[data-chat]").filter({ hasText: "Studio move" }).click();

    await list(page);
    await expect(hits(page)).toHaveCount(2);
    await expect(status(page)).toHaveText("2 bookmarks, kept in this browser only.");
    const { violations } = await new AxeBuilder({ page }).include("dialog").analyze();
    expect(violations).toEqual([]);
    await page.getByRole("checkbox", { name: "Only in Studio move" }).check();
    await expect(status(page)).toHaveText("No bookmarks in this chat.");
    await page.getByRole("checkbox", { name: "Only in Studio move" }).uncheck();
    await page.getByRole("combobox", { name: "Search messages" }).fill("cooking");
    await expect(hits(page)).toHaveCount(1);
    await expect(status(page)).toHaveText("1 of 2 bookmarks.");
    await page.keyboard.press("Enter");
    await expect(log(page).locator("[data-found]")).toContainText("Who's cooking this week?");

    await log(page).getByText("Who's cooking this week?").click({ button: "right" });
    await item(page, "Remove bookmark").click();
    await expect(message(page, "Who's cooking this week?").getByLabel("Bookmarked")).toHaveCount(0);
    await list(page);
    await expect(hits(page)).toHaveCount(1);
});

test("is a filter of the search, typed or chosen", async ({ page }) => {
    await mark(page, "Not me, I did the last two");
    await command(page, "Shift+f");
    await page.getByRole("combobox", { name: "Search messages" }).fill("is:bookmarked");
    await expect(hits(page)).toHaveCount(1);
    await page.getByRole("combobox", { name: "Search messages" }).fill("");
    await dialog(page)
        .getByRole("button", { name: /^Filters/ })
        .click();
    const chosen = dialog(page).getByRole("button", { name: "Bookmarked", exact: true });
    await chosen.press("Enter");
    await expect(chosen).toHaveAttribute("aria-pressed", "true");
    await expect(hits(page)).toHaveCount(1);
    await dialog(page).getByRole("button", { name: "Voice messages", exact: true }).press("Enter");
    await expect(status(page)).toHaveText("0 of 1 bookmark.");
});

test("a deleted message takes its bookmark along, and a disappearing one can't get any", async ({ page }) => {
    await mark(page, "I can do it, but it'll be soup");
    await log(page).getByText("I can do it, but it'll be soup").click({ button: "right" });
    await item(page, "Delete for everyone").click();
    await page
        .getByRole("dialog", { name: "Delete message" })
        .getByRole("button", { name: /^Delete/ })
        .click();
    await list(page);
    await expect(status(page)).toContainText("No bookmarks yet.");
    await page.keyboard.press("Escape");

    await page.locator("[data-chat]").filter({ hasText: "Eun-ji Tanaka" }).click();
    await log(page).getByText("Found the bookshop you were talking about").click({ button: "right" });
    await expect(item(page, "Copy text")).toBeVisible();
    await expect(item(page, "Bookmark")).toHaveCount(0);
});

test("stays when the search index is cleared, and still leads to its message", async ({ page }) => {
    await mark(page, "Not me, I did the last two");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const care = page.getByRole("region", { name: "Search", exact: true });
    await care.getByRole("button", { name: "Clear index" }).click();
    await care
        .getByRole("group", { name: "Clear the search index" })
        .getByRole("button", { name: /^Clear/ })
        .click();
    await expect(care.getByRole("button", { name: "Clear index" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await list(page);
    await expect(hits(page)).toContainText("Open it to see it");
    await page.getByRole("combobox", { name: "Search messages" }).fill("last");
    await expect(status(page)).toHaveText(
        "0 of 1 bookmark. 1 couldn't be searched, because the search index doesn't hold them.",
    );
    await page.getByRole("combobox", { name: "Search messages" }).fill("");
    await hits(page).click();
    await expect(log(page).locator("[data-found]")).toContainText("Not me, I did the last two");
});
