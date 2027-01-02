import { expect, test, type Page } from "@playwright/test";
import { command, isNoise } from "./browsers.ts";

const row = (page: Page, id: string) => page.locator(`[data-chat="${id}"]`);
const log = (page: Page) => page.getByRole("log");
const title = (page: Page) => page.getByRole("main").getByRole("heading", { level: 2 });
const box = (page: Page) => page.getByRole("textbox", { name: /^Message / });
/** The first message in view, and how far below the top it is. */
const reading = (page: Page) =>
    log(page).evaluate((el) => {
        const top = el.getBoundingClientRect().top;
        const first = [...el.querySelectorAll<HTMLElement>("[data-msg]")].find(
            (r) => r.getBoundingClientRect().bottom > top,
        );
        return { id: first?.dataset.msg, top: Math.round((first?.getBoundingClientRect().top ?? 0) - top) };
    });
/** Waits until the messages have stopped moving. Safari glides on for a while, and two looks can fall between its steps. */
const atRest = (page: Page) =>
    log(page).evaluate(
        (el) =>
            new Promise<void>((resolve) => {
                let top = el.scrollTop;
                let since = performance.now();
                const look = () => {
                    if (el.scrollTop !== top) [top, since] = [el.scrollTop, performance.now()];
                    if (performance.now() - since > 300) resolve();
                    else requestAnimationFrame(look);
                };
                look();
            }),
    );
const fromEnd = (page: Page) => log(page).evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);

let problems: string[];
test.beforeEach(async ({ page }) => {
    problems = [];
    page.on("console", (m) => m.type() === "error" && !isNoise(m.text()) && problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(e.message));
    await page.goto("/?demo");
    await expect(row(page, "studio")).toBeVisible();
});
test.afterEach(() => expect(problems).toEqual([]));

test("goes back to where the person was reading, and forward again", async ({ page }) => {
    await row(page, "studio").click();
    await log(page).hover();
    await page.mouse.wheel(0, -700);
    await expect.poll(() => fromEnd(page)).toBeGreaterThan(300);
    await atRest(page);
    const place = await reading(page);
    await row(page, "daniela").click();
    await expect(title(page)).toHaveText("Daniela Ibarra");
    await page.goBack();
    await expect(title(page)).toHaveText("Studio move");
    await expect.poll(() => reading(page)).toEqual(place);
    await page.goForward();
    await expect(title(page)).toHaveText("Daniela Ibarra");
    // Someone who was at the end comes back to the end.
    await expect.poll(() => fromEnd(page)).toBeLessThan(2);
});

test("Back from the first chat shows the list alone, and closes what lies on top", async ({ page }) => {
    await page.setViewportSize({ width: 600, height: 740 });
    await row(page, "studio").click();
    await expect(row(page, "studio")).toBeHidden();
    await command(page, ",");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(row(page, "studio")).toBeVisible();
    await expect(title(page)).toHaveCount(0);
    await page.goForward();
    await expect(title(page)).toHaveText("Studio move");
});

test("keeps the draft and the network of a merged chat, and sends nothing", async ({ page }) => {
    await row(page, "merged-nadia").click();
    await page.locator("#route").click();
    const other = page.getByRole("menuitemradio", { checked: false }).first();
    await other.click();
    const name = await box(page).getAttribute("aria-label");
    await box(page).fill("Not sent yet");
    const count = await log(page).locator("[data-msg]").count();
    await row(page, "studio").click();
    await page.goBack();
    await expect(box(page)).toHaveValue("Not sent yet");
    await expect(box(page)).toHaveAttribute("aria-label", name ?? "");
    await expect(log(page).locator("[data-msg]")).toHaveCount(count);
    await expect(log(page).getByText("Not sent yet")).toHaveCount(0);
});

test("goes back to a search result with its search", async ({ page }) => {
    await row(page, "daniela").click();
    await page.keyboard.press("/");
    const words = page.getByRole("combobox", { name: "Search messages" });
    await words.fill("the");
    await expect(page.getByRole("dialog").getByRole("option").nth(3)).toBeVisible();
    await words.press("Enter");
    const results = page.getByRole("button", { name: "Back to results for “the”" });
    await expect(results).toBeVisible();
    const found = await title(page).innerText();
    await row(page, "jonah").click();
    await expect(title(page)).toContainText("Jonah");
    await page.goBack();
    await expect(title(page)).toHaveText(found);
    await results.click();
    await expect(words).toHaveValue("the");
});

test("the browser only learns how many places there were", async ({ page }) => {
    const before = await page.evaluate(() => [location.href, document.title]);
    await row(page, "studio").click();
    await row(page, "daniela").click();
    expect(await page.evaluate(() => [location.href, document.title])).toEqual(before);
    expect(await page.evaluate(() => history.state as unknown)).toEqual({ place: 2 });
    const kept = await page.evaluate(() =>
        JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]),
    );
    expect(kept).not.toMatch(/studio|daniela/i);
});

test("a reload forgets the places, and one step Back passes what is left of them", async ({ page }) => {
    for (const id of ["studio", "daniela", "jonah"]) await row(page, id).click();
    await page.reload();
    await row(page, "studio").click();
    await expect(title(page)).toHaveText("Studio move");
    await page.goBack();
    await expect(title(page)).toHaveCount(0);
    await page.goBack();
    await expect.poll(() => page.evaluate(() => (history.state as { place: number }).place)).toBe(0);
    await expect(title(page)).toHaveCount(0);
    await page.goForward();
    await expect.poll(() => page.evaluate(() => (history.state as { place: number }).place)).toBe(3);
    await page.goForward();
    await expect(title(page)).toHaveText("Studio move");
});
