import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { command, isNoise } from "./browsers.ts";

const care = (page: Page) => page.getByRole("group", { name: "Search index", exact: true });
const press = (page: Page, name: string) => care(page).getByRole("button", { name, exact: true }).click();
/** The line about search, which says what state the index is in. */
const line = (page: Page) =>
    page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Search and Activity" }) });
const openSettings = async (page: Page) => {
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.locator("summary", { hasText: "Troubleshooting" }).click();
    await expect(line(page).getByRole("img", { name: /Working|Limited|Under way/ })).toBeVisible();
    if (!(await care(page).isVisible())) await line(page).getByText("Details").click();
    await expect(care(page)).toContainText("Space used");
};
/** What stands beside a name in the list of facts. */
const fact = (page: Page, name: string) => care(page).locator("dl > div").filter({ hasText: name }).locator("dd");

let problems: string[];
test.beforeEach(async ({ page }) => {
    problems = [];
    page.on("console", (m) => m.type() === "error" && !isNoise(m.text()) && problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(e.message));
    await page.goto("/?demo");
});
test.afterEach(() => expect(problems).toEqual([]));

test("shows what search covers", async ({ page }) => {
    await openSettings(page);
    await expect(fact(page, "Messages search can find")).toHaveText(/^[1-9][\d,.\s]*$/);
    await expect(fact(page, "Oldest one")).toHaveText(/\d{4}/);
    await expect(fact(page, "Messages that can't be read yet")).toHaveText("0");
    await expect(fact(page, "Space used")).toHaveText(/^About .* [KM]B$/);
});

test("rebuilds with progress, goes on while the settings are closed, and stops when told", async ({ page }) => {
    await openSettings(page);
    // With the keyboard, because Safari gives a pressed button no focus.
    await care(page).getByRole("button", { name: "Rebuild index" }).press("Enter");
    const bar = care(page).getByRole("progressbar", { name: "Reading messages" });
    await expect(bar).toBeVisible();
    await expect(care(page).getByRole("button", { name: "Stop" })).toBeFocused();
    await expect(care(page).getByRole("button", { name: "Clear index" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await openSettings(page);
    await expect(bar).toBeVisible();
    await press(page, "Stop");
    await expect(bar).toHaveCount(0);
    await expect(care(page).getByRole("button", { name: "Rebuild index" })).toBeEnabled();
});

test("clears only after asking, with the keyboard alone, and search says so", async ({ page }) => {
    await openSettings(page);
    const clear = care(page).getByRole("button", { name: "Clear index" });
    await clear.press("Enter");
    for (const words of [
        "empties search and Activity",
        "won't appear in either until you rebuild the index, which starts with recent messages only",
        "Your chats, drafts, unsent messages and encryption keys stay.",
    ]) {
        await expect(care(page)).toContainText(words);
    }
    await expect(care(page).getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(care(page).getByRole("button", { name: "Rebuild index" })).toBeFocused();
    await expect(fact(page, "Messages search can find")).not.toHaveText("0");

    await clear.press("Enter");
    await expect(care(page).getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Enter");
    await expect(fact(page, "Messages search can find")).toHaveText("0");
    await expect(clear).toHaveCount(0);
    await expect(line(page)).toContainText("Search and Activity stay empty until you rebuild it.");
    await expect(care(page).getByRole("button", { name: "Rebuild index" })).toBeFocused();
    await page.keyboard.press("Escape");

    await command(page, "Shift+f");
    const search = page.getByRole("dialog", { name: "Search messages" });
    await page.getByRole("combobox", { name: "Search messages" }).fill("the");
    await expect(search.getByRole("status")).toHaveText(
        "The search index of this browser was cleared, so there is nothing to search.",
    );
    await search.getByRole("button", { name: "Rebuild the index" }).click();
    await expect(search.getByRole("option").first()).toBeVisible({ timeout: 15_000 });
});

for (const colorScheme of ["light", "dark"] as const) {
    test(`the question before clearing is readable and fits a phone, ${colorScheme}`, async ({ page }) => {
        await page.emulateMedia({ colorScheme });
        await page.setViewportSize({ width: 340, height: 640 });
        await openSettings(page);
        await press(page, "Clear index");
        await expect(care(page).getByRole("group", { name: "Clear the search index" })).toBeInViewport();
        const spill = await care(page).evaluate((el) => el.scrollWidth > el.clientWidth);
        expect(spill).toBe(false);
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    });
}
