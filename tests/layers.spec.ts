import { expect, test, type Page } from "@playwright/test";
import { command } from "./browsers.ts";

const row = (page: Page, id: string) => page.locator(`[data-chat="${id}"]`);
const box = (page: Page) => page.getByRole("textbox", { name: /^Message / });
const bubbles = (page: Page) => page.getByRole("log").locator("[data-msg]");
const sheet = (page: Page) => page.getByRole("dialog", { name: "Details" });
/** The inbox's button, which shows how many chats are unread. */
const unread = (page: Page) => page.getByRole("group", { name: "Show" }).getByRole("button", { name: /^Inbox/ });

test.beforeEach(async ({ page }) => {
    await page.goto("/?demo");
    await expect(row(page, "family")).toBeVisible();
});

for (const width of [390, 800]) {
    test(`nothing under the details can be typed in or changed at ${width} pixels`, async ({ page }) => {
        await page.setViewportSize({ width, height: 740 });
        await row(page, "studio").click();
        await box(page).fill("Half a thought");
        const before = await bubbles(page).count();
        await page.getByRole("button", { name: "Details" }).click();
        await expect(sheet(page).getByRole("button", { name: "Close details" })).toBeFocused();
        for (const key of ["r", "x", "Enter", "e", "j", "u"]) {
            // Enter would rightly press the close button.
            if (key === "Enter") await sheet(page).evaluate(() => (document.activeElement as HTMLElement).blur());
            await page.keyboard.press(key);
        }
        await command(page, "k");
        for (const key of ["Tab", "Tab", "Shift+Tab", "Shift+Tab"]) {
            await page.keyboard.press(key);
            expect(
                await page.evaluate(() => !!document.activeElement?.closest("main, section[aria-label=Chats]")),
            ).toBe(false);
        }
        await expect(sheet(page)).toBeVisible();
        await expect(page.getByRole("dialog")).toHaveCount(1);
        await page.keyboard.press("Escape");
        await expect(sheet(page)).toHaveCount(0);
        await expect(page.getByRole("button", { name: "Details" })).toBeFocused();
        await expect(box(page)).toHaveValue("Half a thought");
        await expect(bubbles(page)).toHaveCount(before);
        await box(page).press("Control+Enter");
        await expect(bubbles(page).filter({ hasText: "Half a thought" })).toHaveCount(1);
    });
}

test("details move between the side and the top without losing a draft", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 740 });
    await row(page, "studio").click();
    await page.getByRole("button", { name: "Details" }).click();
    const docked = page.getByRole("complementary", { name: "Details" });
    await expect(docked).toBeVisible();
    await box(page).fill("Still here");
    await page.setViewportSize({ width: 900, height: 740 });
    await expect(sheet(page)).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 740 });
    await expect(sheet(page)).toHaveCount(0);
    await expect(docked).toBeVisible();
    await box(page).press("Control+Enter");
    await expect(bubbles(page).filter({ hasText: "Still here" })).toHaveCount(1);
});

test("a file dropped outside a chat doesn't replace Beepette", async ({ page }) => {
    const kept = await page.evaluate(() => {
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(new File(["x"], "x.txt"));
        return ["dragover", "drop"].map(
            (type) =>
                !document
                    .querySelector("[data-chat]")!
                    .dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer })),
        );
    });
    expect(kept).toEqual([true, true]);
});

test("archiving a chat neither opens nor reads the next one", async ({ page }) => {
    await row(page, "family").click();
    await expect(unread(page)).toHaveText(/^\d+$/);
    const count = await unread(page).textContent();
    await page.keyboard.press("e");
    await expect(row(page, "family")).toHaveCount(0);
    await expect(page.locator("[data-chat][aria-current]")).toHaveCount(0);
    const next = page.locator("[data-chat]:focus");
    await expect(next).toHaveCount(1);
    await page.waitForTimeout(500);
    await expect(unread(page)).toHaveText(count ?? "");
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(row(page, "family")).toHaveAttribute("aria-current", "true");
    await expect(unread(page)).toHaveText(count ?? "");
    await page.keyboard.press("e");
    // Pinned again, it came back as the last pin, so another chat is next now.
    await expect(next).toHaveCount(1);
    const later = (await next.getAttribute("data-chat")) ?? "";
    await page.keyboard.press("Enter");
    await expect(row(page, later)).toHaveAttribute("aria-current", "true");
});

test("archiving from the palette or a row's menu keeps to the list as well", async ({ page }) => {
    await row(page, "family").click();
    await command(page, "k");
    await page.getByRole("combobox").fill("Archive:");
    await page.keyboard.press("Enter");
    await expect(row(page, "family")).toHaveCount(0);
    await expect(page.locator("[data-chat]:focus")).toHaveCount(1);
    await expect(page.locator("[data-chat][aria-current]")).toHaveCount(0);
    await row(page, "studio").click();
    await row(page, "studio").click({ button: "right" });
    await page.getByRole("menuitem", { name: /^Archive/ }).click();
    await expect(row(page, "studio")).toHaveCount(0);
    await expect(page.locator("[data-chat]:focus")).toHaveCount(1);
    await expect(page.locator("[data-chat][aria-current]")).toHaveCount(0);
});

for (const [width, height] of [
    [640, 400],
    [320, 568],
] as const) {
    test(`the shortcuts start at the first and reach the last at ${width} by ${height}`, async ({ page }) => {
        const help = page.getByRole("dialog", { name: "Shortcuts" });
        await page.setViewportSize({ width, height });
        await page.keyboard.press("?");
        await expect(help.getByText("Find a chat or action")).toBeInViewport({ ratio: 1 });
        await expect(help.getByRole("heading", { name: "Shortcuts" })).toBeInViewport({ ratio: 1 });
        await expect(help.getByRole("button", { name: "Close" })).toBeInViewport({ ratio: 1 });
        await page.keyboard.press("End");
        await expect(help.getByText("Show shortcuts, also while writing")).toBeInViewport({ ratio: 1 });
        // Browsers can ignore a key that comes while they are still scrolling, so it is pressed until it works.
        await expect(async () => {
            await page.keyboard.press("Home");
            await expect(help.getByText("Find a chat or action")).toBeInViewport({ ratio: 1, timeout: 1000 });
        }).toPass({ timeout: 10_000 });
        await page.keyboard.press("Escape");
        await expect(help).toHaveCount(0);
    });
}

test("on a computer, even in a small window, nothing changes for touch", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 740 });
    const before = await page.evaluate(() => history.length);
    const row = page.locator('[data-chat="studio"]');
    // The bar stays at the side, with everything in it.
    const bar = page.getByRole("navigation", { name: "Lists, networks and labels" });
    expect((await bar.boundingBox())?.width).toBe(56);
    await expect(bar.getByRole("button", { name: "Shortcuts" })).toBeVisible();

    await row.click({ button: "right" });
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    // Where it was clicked, not at the bottom.
    expect((await menu.boundingBox())!.width).toBeLessThan(300);
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);

    // A drag that ends where it began still counts as a click.
    const box = (await row.boundingBox())!;
    await page.mouse.move(box.x + 200, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(box.x + 60, box.y + 20, { steps: 5 });
    await expect(page.locator("[data-swipe]")).toHaveCount(0);
    await page.mouse.up();
    await expect(page.getByRole("button", { name: "Back to chats" })).toBeVisible();
    // Only the chat is a place to come back from.
    expect(await page.evaluate(() => history.length)).toBe(before + 1);
});
