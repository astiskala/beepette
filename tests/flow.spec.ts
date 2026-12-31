import { expect, test, type Page } from "@playwright/test";
import { command } from "./browsers.ts";

const row = (page: Page, id: string) => page.locator(`[data-chat="${id}"]`);
const box = (page: Page) => page.getByRole("textbox", { name: /^Message / });
const log = (page: Page) => page.getByRole("log");
const bubble = (page: Page, text: string) => log(page).locator("[data-msg]").filter({ hasText: text });
const fromEnd = (page: Page) =>
    log(page).evaluate((el) => Math.abs(Math.round(el.scrollHeight - el.scrollTop - el.clientHeight)));

test.beforeEach(async ({ page }) => {
    await page.goto("/?demo");
    await expect(row(page, "family")).toBeVisible();
});

test("a reply in a merged chat says where it goes", async ({ page }) => {
    await row(page, "merged-nadia").click();
    await page.getByRole("button", { name: /^Send on / }).click();
    await page.getByRole("menuitemradio", { name: /^Signal/ }).click();
    const theirs = log(page)
        .getByRole("group", { name: /^Nadia.*WhatsApp, Personal$/ })
        .last();
    await theirs.focus();
    await page.keyboard.press("r");
    await expect(page.getByText(/^Reply through WhatsApp, Personal to Nadia/)).toBeVisible();
    await expect(box(page)).toHaveAccessibleDescription(/Replies through WhatsApp, Personal/);
    await box(page).fill("Here is my answer");
    await box(page).press("Control+Enter");
    await expect(page.getByRole("button", { name: /^Send on WhatsApp, Personal/ })).toBeVisible();
    const mine = log(page)
        .getByRole("group", { name: /^You.*WhatsApp, Personal$/ })
        .filter({ hasText: "Here is my answer" });
    await expect(mine).toHaveCount(1);
    await mine.hover();
    await mine.getByRole("button", { name: /^More for/ }).click();
    await expect(page.getByText("Sent through WhatsApp, Personal")).toBeVisible();
});

test("says before sending that marks go out as typed", async ({ page }) => {
    await row(page, "daniela").click();
    await box(page).fill("**Now**");
    await expect(page.getByText("Google Messages doesn't take formatting, so the marks go as typed.")).toBeVisible();
    await box(page).press("Control+Enter");
    await expect(bubble(page, "**Now**")).toHaveCount(1);
    await row(page, "studio").click();
    await box(page).fill("**Now**");
    await expect(page.getByText(/marks go as typed/)).toHaveCount(0);
});

test("goes back to the results of a search and on to the next one", async ({ page }) => {
    await command(page, "k");
    await page.getByRole("dialog").getByRole("button", { name: "Search messages" }).click();
    const words = page.getByRole("combobox", { name: "Search messages" });
    await words.fill("the");
    const hits = page.getByRole("dialog").getByRole("option");
    await expect(hits.nth(4)).toBeVisible();
    for (let i = 0; i < 3; i++) await words.press("ArrowDown");
    await expect(hits.nth(3)).toHaveAttribute("aria-selected", "true");
    const chosen = await hits.nth(3).innerText();
    await words.press("Enter");
    const back = page.getByRole("button", { name: "Back to results for “the”" });
    await back.click();
    await expect(words).toHaveValue("the");
    const active = page.getByRole("dialog").getByRole("option", { selected: true });
    await expect(active).toHaveCount(1);
    await expect(active).toHaveText(chosen, { useInnerText: true });
    await expect(active).toBeInViewport();
    await words.press("ArrowDown");
    await expect(hits.nth(4)).toHaveAttribute("aria-selected", "true");
    await words.press("Enter");
    await page.getByRole("button", { name: "Forget these results" }).click();
    await expect(back).toHaveCount(0);
    await command(page, "Shift+f");
    await expect(words).toHaveValue("");
});

for (const answer of ["Cancel", "Delete"]) {
    test(`the keyboard keeps its place after "${answer}" on deleting a message`, async ({ page }) => {
        await row(page, "chidi").click();
        const mine = bubble(page, "Save me a seat");
        await mine.focus();
        await mine.getByRole("button", { name: /^More for/ }).press("Enter");
        await page.getByRole("menuitem", { name: "Delete for everyone" }).press("Enter");
        await page.getByRole("dialog").getByRole("button", { name: answer }).press("Enter");
        await expect(page.getByRole("dialog")).toHaveCount(0);
        await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest("[data-msg]"))).toBe(true);
    });
}

test("a chat's own menu does what the row's menu does, and letters show only while they work", async ({ page }) => {
    await row(page, "studio").click();
    const more = page.getByRole("button", { name: "More for this chat" });
    await more.press("Enter");
    await expect(page.getByRole("menuitem", { name: "Mute M" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(more).toBeFocused();
    await page.getByRole("button", { name: "Settings" }).click();
    await page.getByLabel("Use single-letter shortcuts").uncheck();
    await page.getByRole("combobox", { name: "Chat list width" }).selectOption("Wide");
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await expect(page.getByRole("separator", { name: "Chat list width" })).toHaveAttribute("aria-valuenow", "400");
    await more.press("Enter");
    await page.getByRole("menuitem", { name: "Mute", exact: true }).press("Enter");
    await expect(row(page, "studio").getByLabel("Muted")).toBeVisible();
    await page.getByRole("button", { name: "Settings" }).click();
    await page.getByRole("button", { name: "Show shortcuts" }).click();
    await expect(page.getByText("Next chat", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Single-letter shortcuts are off in the settings.")).toBeVisible();
    // Nor is there a title above nothing.
    const help = page.getByRole("dialog", { name: "Shortcuts" });
    await expect(help.getByRole("heading", { name: "Open chat" })).toHaveCount(0);
    await expect(help.getByRole("heading", { name: "Writing" })).toBeVisible();
});

test("offers the way back to the newest message from far up", async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 420 });
    await row(page, "studio").click();
    const latest = page.getByRole("button", { name: "Latest", exact: true });
    await expect.poll(() => fromEnd(page)).toBe(0);
    await expect(latest).toHaveCount(0);
    await log(page).evaluate((el) => (el.scrollTop = 0));
    await latest.click();
    await expect.poll(() => fromEnd(page)).toBeLessThan(2);
    await expect(latest).toHaveCount(0);
    await expect(log(page)).toBeFocused();
});
