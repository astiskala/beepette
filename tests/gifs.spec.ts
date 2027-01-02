import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { isNoise, settled } from "./browsers.ts";
import { playKlipy } from "./klipy.ts";

// A worker's own requests can't be answered in KLIPY's place.
test.use({ serviceWorkers: "block" });

const open = async (page: Page, id: string) => page.locator(`[data-chat="${id}"]`).click();
const box = (page: Page) => page.getByRole("textbox", { name: /^Message / });
const button = (page: Page) => page.getByRole("button", { name: "Add an emoji or GIF" });
const panel = (page: Page) => page.getByRole("dialog", { name: "Choose an emoji or GIF" });
const field = (page: Page) => panel(page).getByRole("textbox", { name: "Search KLIPY" });
const gif = (page: Page, name: string) => panel(page).getByRole("button", { name, exact: true });
const tray = (page: Page) => page.getByRole("list", { name: "Attached files" }).getByRole("listitem");

let problems: string[];
let klipy: Awaited<ReturnType<typeof playKlipy>>;
test.beforeEach(async ({ page }) => {
    problems = [];
    page.on("console", (m) => m.type() === "error" && !isNoise(m.text()) && problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(e.message));
    klipy = await playKlipy(page);
    await page.goto("/?demo");
});
test.afterEach(() => expect(problems).toEqual([]));

test("asks KLIPY only once the GIFs are opened, and then for what the person typed", async ({ page }) => {
    await open(page, "studio");
    await button(page).click();
    await panel(page).getByRole("textbox", { name: "Find an emoji" }).fill("rocket");
    await settled(page);
    const before = await panel(page).boundingBox();
    expect(klipy.asked).toEqual([]);

    await panel(page).getByRole("tab", { name: "GIFs" }).click();
    await expect(gif(page, "popular 1 0")).toBeVisible();
    expect(klipy.asked[0]).toBe("/api/v1/test-key/gifs/trending?page=1&per_page=24&content_filter=medium");
    expect((await panel(page).boundingBox())?.height).toBe(before?.height);
    await expect(panel(page).getByRole("img", { name: "Powered by KLIPY" })).toBeVisible();
    const { violations } = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
    expect(violations).toEqual([]);

    await field(page).pressSequentially("hi cat");
    await expect(gif(page, "hi cat 1 0")).toBeVisible();
    const searches = klipy.asked.filter((a) => a.includes("/search"));
    expect(searches).toEqual(["/api/v1/test-key/gifs/search?page=1&per_page=24&content_filter=medium&q=hi+cat"]);
    await gif(page, "hi cat 1 23").scrollIntoViewIfNeeded();
    await expect(gif(page, "hi cat 2 0")).toBeAttached();
    await expect(gif(page, "hi cat 1 0")).toBeAttached();

    // The same words again start from their first page.
    await field(page).fill("dog");
    await expect(gif(page, "dog 1 0")).toBeVisible();
    await field(page).fill("hi cat");
    await expect(gif(page, "hi cat 1 0")).toBeVisible();

    await field(page).fill("nothing");
    await expect(panel(page).getByText("No GIFs found")).toBeVisible();
});

test("a picked GIF waits with the files, and goes in the form the network takes", async ({ page }) => {
    await open(page, "studio");
    await button(page).click();
    await panel(page).getByRole("tab", { name: "GIFs" }).click();
    await gif(page, "popular 1 1").click();
    await expect(panel(page)).toHaveCount(0);
    await expect(tray(page)).toContainText("popular-1-1.mp4");
    await expect(box(page)).toBeFocused();
    await page.keyboard.type("Look");
    await page.keyboard.press("Control+Enter");
    await expect(tray(page)).toHaveCount(0);
    await expect(page.getByRole("log").locator("[data-msg]").last()).toContainText("Look");

    // This network takes pictures only.
    await open(page, "daniela");
    await button(page).click();
    await panel(page).getByRole("tab", { name: "GIFs" }).click();
    await gif(page, "popular 1 2").click();
    await expect(tray(page)).toContainText("popular-1-2.gif");
});

test("nothing moves for someone who asked for less motion", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "studio");
    await button(page).click();
    await panel(page).getByRole("tab", { name: "GIFs" }).click();
    await expect(gif(page, "popular 1 1").locator("img")).toHaveAttribute("src", /\.jpg$/);
    await gif(page, "popular 1 1").click();
    await expect(tray(page).locator("video")).toHaveJSProperty("paused", true);

    await open(page, "daniela");
    await button(page).click();
    await panel(page).getByRole("tab", { name: "GIFs" }).click();
    await gif(page, "popular 1 2").click();
    await expect(tray(page)).toContainText("popular-1-2.gif");
    await expect(tray(page).locator("img")).toHaveCount(0);
});

test("says why there are no GIFs, and tries again", async ({ page }) => {
    await open(page, "studio");
    klipy.fails = true;
    await button(page).click();
    await panel(page).getByRole("tab", { name: "GIFs" }).click();
    await expect(panel(page).getByText("KLIPY is busy. Try again later.")).toBeVisible();
    klipy.fails = false;
    await panel(page).getByRole("button", { name: "Try again" }).click();
    await expect(gif(page, "popular 1 0")).toBeVisible();
    // Browsers report the refusal themselves.
    problems = problems.filter((p) => !p.includes("429"));
});
