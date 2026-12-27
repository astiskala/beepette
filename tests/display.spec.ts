import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { isNoise } from "./browsers.ts";

const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
const log = (page: Page) => page.getByRole("log");
const openSettings = (page: Page) => page.getByRole("button", { name: "Settings", exact: true }).click();
const closeSettings = (page: Page) => settings(page).getByRole("button", { name: "Close" }).click();
const choose = async (page: Page, wanted: Record<string, string>) => {
    await openSettings(page);
    for (const [label, value] of Object.entries(wanted)) await settings(page).getByLabel(label).selectOption(value);
    await closeSettings(page);
};
const openChat = (page: Page, name: string) => page.locator("[data-chat]").filter({ hasText: name }).first().click();
/** How large the words, the bubbles and the rows are now, in pixels. */
const sizes = (page: Page) =>
    page.evaluate(() => {
        const bubble = [...document.querySelectorAll("[role=log] [data-bubble]")].at(-1);
        const row = document.querySelector("ul [data-chat]");
        const box = document.querySelector("#composer");
        if (!bubble || !row || !box) throw new Error("Something is missing");
        const [words, typed] = [getComputedStyle(bubble), getComputedStyle(box)];
        return {
            words: Number.parseFloat(words.fontSize),
            typed: Number.parseFloat(typed.fontSize),
            within: Number.parseFloat(words.paddingTop),
            row: row.getBoundingClientRect().height,
            name: Number.parseFloat(getComputedStyle(row).fontSize),
        };
    });
const USUAL = { words: 14, typed: 14, within: 6, row: 58, name: 14 };

let problems: string[];
test.beforeEach(async ({ page }) => {
    problems = [];
    page.on("console", (m) => m.type() === "error" && !isNoise(m.text()) && problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(e.message));
    await page.goto("/?demo");
});
test.afterEach(() => expect(problems).toEqual([]));

test("change messages and lists at once, stay after a reload, and are reset without touching the rest", async ({
    page,
}) => {
    await openChat(page, "Jonah Whitlock");
    expect(await sizes(page)).toEqual(USUAL);
    await openSettings(page);
    await settings(page).getByRole("checkbox", { name: "Send with Enter" }).check();
    const example = settings(page).getByRole("img", { name: "How messages look" });
    const before = (await example.boundingBox())?.height ?? 0;
    await settings(page).getByLabel("Message text size").selectOption("Extra large");
    await settings(page).getByLabel("Spacing").selectOption("Spacious");
    expect((await example.boundingBox())?.height).toBeGreaterThan(before + 30);
    await closeSettings(page);
    const large = { words: 18.9, typed: 18.9, within: 10, row: 70, name: 14 };
    expect(await sizes(page)).toEqual(large);
    await page.reload();
    await openChat(page, "Jonah Whitlock");
    expect(await sizes(page)).toEqual(large);
    await openSettings(page);
    await settings(page).getByRole("button", { name: "Reset display settings" }).click();
    await expect(settings(page).getByLabel("Message text size")).toHaveValue("usual");
    await expect(settings(page).getByRole("checkbox", { name: "Send with Enter" })).toBeChecked();
    await closeSettings(page);
    expect(await sizes(page)).toEqual(USUAL);
});

test("the theme and the width of the chat list are display settings too", async ({ page }) => {
    const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
    const width = page.getByRole("separator", { name: "Chat list width" });
    await choose(page, { Theme: "Dark", "Chat list width": "Wide" });
    expect(await theme()).toBe("dark");
    await expect(page.getByRole("button", { name: "Theme: dark" })).toBeVisible();
    await expect(width).toHaveAttribute("aria-valuenow", "400");
    await openSettings(page);
    await settings(page).getByRole("button", { name: "Reset display settings" }).click();
    await expect(settings(page).getByLabel("Theme")).toHaveValue("system");
    await closeSettings(page);
    expect(await theme()).toBeUndefined();
    await expect(width).toHaveAttribute("aria-valuenow", "312");
});

test("settings are on the page before anything is drawn", async ({ page }) => {
    await choose(page, { "Message text size": "Large", Contrast: "Higher", Motion: "Reduced" });
    await page.getByRole("button", { name: /theme/i }).click();
    const now = await page.evaluate(() => JSON.stringify(document.documentElement.dataset));
    const wanted = JSON.parse(now) as Record<string, string>;
    expect(wanted).toMatchObject({ size: "large", contrast: "more", motion: "less" });
    await page.addInitScript(() => {
        new MutationObserver((_, watch) => {
            if (!document.querySelector("#root")?.firstChild) return;
            watch.disconnect();
            sessionStorage.setItem("first", JSON.stringify(document.documentElement.dataset));
        }).observe(document, { childList: true, subtree: true });
    });
    await page.reload();
    await expect(page.locator("[data-chat]").first()).toBeVisible();
    expect(JSON.parse((await page.evaluate(() => sessionStorage.getItem("first"))) ?? "{}")).toMatchObject(wanted);
});

test("a message that is being read stays where it is when its size changes, and so does the end", async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 420 });
    await openChat(page, "Studio move");
    const gap = () => log(page).evaluate((el) => Math.round(el.scrollHeight - el.clientHeight - el.scrollTop));
    await expect.poll(gap).toBe(0);
    await choose(page, { "Message text size": "Extra large", Spacing: "Spacious" });
    await expect.poll(gap).toBe(0);
    await log(page).evaluate((el) => (el.scrollTop = el.scrollHeight / 2));
    /** The message at the top, and how far down it is. */
    const first = () =>
        log(page).evaluate((el) => {
            const top = el.getBoundingClientRect().top;
            const row = [...el.querySelectorAll<HTMLElement>("[data-msg]")].find(
                (r) => r.getBoundingClientRect().bottom > top,
            );
            return { id: row?.dataset.msg, top: Math.round((row?.getBoundingClientRect().top ?? 0) - top) };
        });
    const before = await first();
    await choose(page, { "Message text size": "Small", Spacing: "Compact" });
    const after = await first();
    expect(after.id).toBe(before.id);
    expect(Math.abs(after.top - before.top)).toBeLessThanOrEqual(2);
});

test("motion and contrast follow the device, and can be asked for without it", async ({ page }) => {
    const root = page.locator("html");
    await page.emulateMedia({ reducedMotion: "no-preference", contrast: "no-preference" });
    await expect(root).toHaveAttribute("data-motion", "");
    await expect(root).toHaveAttribute("data-contrast", "");
    await page.emulateMedia({ reducedMotion: "reduce", contrast: "more" });
    await expect(root).toHaveAttribute("data-motion", "less");
    await expect(root).toHaveAttribute("data-contrast", "more");
    await page.emulateMedia({ reducedMotion: "no-preference", contrast: "no-preference" });
    await choose(page, { Motion: "Reduced", Contrast: "Higher" });
    await expect(root).toHaveAttribute("data-motion", "less");
    await expect(root).toHaveAttribute("data-contrast", "more");
    await openSettings(page);
    const moves = await settings(page)
        .getByRole("checkbox", { name: "Send with Enter" })
        .evaluate((el) => getComputedStyle(el, "::before").transitionDuration);
    expect(moves).toBe("0s");
});

const LOOKS = [
    { name: "small and compact", size: "Small", spacing: "Compact", contrast: "Same as device" },
    { name: "large, spacious and strong", size: "Extra large", spacing: "Spacious", contrast: "Higher" },
];
for (const look of LOOKS)
    for (const colorScheme of ["light", "dark"] as const)
        for (const width of [320, 820, 1440])
            test(`nothing overlaps or is cut off, ${look.name}, ${colorScheme}, ${width} wide`, async ({ page }) => {
                await page.emulateMedia({ colorScheme });
                await page.setViewportSize({ width, height: 740 });
                await choose(page, {
                    "Message text size": look.size,
                    Spacing: look.spacing,
                    Contrast: look.contrast,
                });
                const cut = await page
                    .locator("ul [data-chat]")
                    .evaluateAll((all) => all.filter((el) => el.scrollHeight > el.clientHeight).length);
                expect(cut).toBe(0);
                await openChat(page, "Nadia Haddad");
                await expect(page.locator("#composer")).toBeVisible();
                expect(await log(page).evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
                // What says where a message goes stays in sight.
                await expect(page.getByRole("button", { name: /^Send (on|via|to|through)/i }).first()).toBeInViewport();
                expect(
                    (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze()).violations,
                ).toEqual([]);
            });
