import { expect, test, type Locator, type Page } from "@playwright/test";
import { command, settled } from "./browsers.ts";

const row = (page: Page, id: string) => page.locator(`[data-chat="${id}"]`);
const heightOf = async (el: Locator) => (await el.boundingBox())?.height;

/** Every height that an element has from now on. */
const watched = async (el: Locator) => {
    const seen = await el.evaluateHandle((node) => {
        const heights = [node.getBoundingClientRect().height];
        new ResizeObserver(() => heights.push(node.getBoundingClientRect().height)).observe(node);
        return heights;
    });
    return () => seen.jsonValue();
};

test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/?demo");
    await expect(row(page, "studio")).toBeVisible();
});

/** Looks for people in ways that find many, few and none. */
const lookAround = async (dialog: Locator) => {
    const box = dialog.getByRole("searchbox");
    for (const words of ["greta", "nobody at all", ""]) await box.fill(words);
};

test("a new chat keeps the size of its window, however many people it finds", async ({ page }) => {
    await page.getByRole("button", { name: "New chat", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "New chat" });
    const heights = await watched(dialog);
    await lookAround(dialog);
    expect(new Set(await heights()).size).toBe(1);
});

test("a new group does too, also once someone is chosen", async ({ page }) => {
    await page.getByRole("button", { name: "New chat", exact: true }).click();
    await page.getByRole("button", { name: "New group" }).click();
    const dialog = page.getByRole("dialog", { name: "New group" });
    const heights = await watched(dialog);
    await lookAround(dialog);
    await dialog.getByRole("checkbox").first().check();
    await expect(dialog.getByText(/^Chosen:/)).toBeVisible();
    expect(new Set(await heights()).size).toBe(1);
});

test("the emoji keep their room while they load and while someone looks for one", async ({ page }) => {
    const { promise: held, resolve: release } = Promise.withResolvers<undefined>();
    await page.route(/compact-.*\.js/, async (route) => {
        await held;
        await route.continue();
    });
    await row(page, "studio").click();
    await page.getByRole("button", { name: "Add an emoji" }).click();
    const panel = page.getByRole("dialog", { name: "Choose an emoji" });
    await expect(panel.getByText("Loading")).toBeVisible();
    await settled(page);
    const before = await heightOf(panel);
    release(undefined);
    await expect(panel.getByRole("button", { name: "grinning face", exact: true })).toBeVisible();
    expect(await heightOf(panel)).toBe(before);
    await panel.getByRole("textbox", { name: "Find an emoji" }).fill("no such emoji");
    await expect(panel.getByText("No emoji found")).toBeVisible();
    expect(await heightOf(panel)).toBe(before);
});

test("search keeps the room of its last results until the next ones are there", async ({ page }) => {
    await command(page, "Shift+f");
    const dialog = page.getByRole("dialog", { name: "Search messages" });
    const box = page.getByRole("combobox", { name: "Search messages" });
    await box.fill("the");
    await expect(dialog.getByRole("option").nth(5)).toBeVisible();
    const before = (await heightOf(dialog)) ?? 0;
    const heights = await watched(dialog);
    await box.fill("th");
    await expect(dialog.getByRole("status")).toContainText("Searching");
    await expect(dialog.getByRole("option").nth(5)).toBeVisible();
    expect(Math.min(...(await heights()))).toBeGreaterThan(before - 30);
});

test("someone who starts typing doesn't move the messages", async ({ page }) => {
    await row(page, "studio").click();
    const typing = page.getByText("Greta Novak is typing");
    await expect(typing).toBeVisible();
    const log = page.getByRole("log");
    // The chat still grows just after it opens. It is back at its end before the next frame, but can be measured between.
    await expect(async () => {
        const [words, messages, last] = await Promise.all([
            typing.boundingBox(),
            log.boundingBox(),
            log.locator("[data-msg]").last().boundingBox(),
        ]);
        if (!words || !messages || !last) throw new Error("Not on screen");
        // It lies within the messages' own space, below the last of them.
        expect(words.y + words.height).toBeLessThanOrEqual(messages.y + messages.height + 1);
        expect(words.y).toBeGreaterThanOrEqual(last.y + last.height - 1);
    }).toPass({ timeout: 5000 });
});
