import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { command, isNoise } from "./browsers.ts";

const row = (page: Page, id: string) => page.locator(`[data-chat="${id}"]`);
const log = (page: Page) => page.getByRole("log");
const title = (page: Page) => page.getByRole("heading", { level: 2 });
const box = (page: Page) => page.getByRole("textbox", { name: /^Message / });
const back = (page: Page) => page.getByRole("main").getByRole("button", { name: "Back", exact: true });
const forward = (page: Page) => page.getByRole("main").getByRole("button", { name: "Forward", exact: true });
/** The first message in view, and how far below the top it is. */
const reading = (page: Page) =>
    log(page).evaluate((el) => {
        const top = el.getBoundingClientRect().top;
        const first = [...el.querySelectorAll<HTMLElement>("[data-msg]")].find(
            (r) => r.getBoundingClientRect().bottom > top,
        );
        return { id: first?.dataset.msg, top: Math.round((first?.getBoundingClientRect().top ?? 0) - top) };
    });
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
    await expect(back(page)).toHaveCount(0);
    await log(page).hover();
    await page.mouse.wheel(0, -700);
    await expect.poll(() => fromEnd(page)).toBeGreaterThan(300);
    const place = await reading(page);
    await row(page, "daniela").click();
    await expect(title(page)).toHaveText("Daniela Ibarra");
    await back(page).click();
    await expect(title(page)).toHaveText("Studio move");
    await expect.poll(() => reading(page)).toEqual(place);
    await expect(back(page)).toHaveAttribute("aria-disabled", "true");
    await forward(page).click();
    await expect(title(page)).toHaveText("Daniela Ibarra");
    // Someone who was at the end comes back to the end.
    await expect.poll(() => fromEnd(page)).toBeLessThan(2);
    await expect(forward(page)).toBeFocused();
});

test("works from the keyboard and the palette, but not while writing", async ({ page }) => {
    await row(page, "studio").click();
    await row(page, "daniela").click();
    await page.keyboard.press("b");
    await expect(title(page)).toHaveText("Studio move");
    await page.keyboard.press("f");
    await expect(title(page)).toHaveText("Daniela Ibarra");
    await box(page).pressSequentially("bf");
    await expect(box(page)).toHaveValue("bf");
    await expect(title(page)).toHaveText("Daniela Ibarra");
    await command(page, "k");
    await page.getByRole("combobox", { name: "Find a chat or action" }).fill("back to");
    await page.getByRole("option", { name: /^Back to Studio move/ }).click();
    await expect(title(page)).toHaveText("Studio move");
    await page.keyboard.press("f");
    await expect(box(page)).toHaveValue("bf");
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
    await back(page).click();
    await expect(box(page)).toHaveValue("Not sent yet");
    await expect(box(page)).toHaveAttribute("aria-label", name ?? "");
    await expect(log(page).locator("[data-msg]")).toHaveCount(count);
    await expect(log(page).getByText("Not sent yet")).toHaveCount(0);
});

test("goes back to a search result with its search", async ({ page }) => {
    await row(page, "daniela").click();
    await command(page, "Shift+f");
    const words = page.getByRole("combobox", { name: "Search messages" });
    await words.fill("the");
    await expect(page.getByRole("dialog").getByRole("option").nth(3)).toBeVisible();
    await words.press("Enter");
    const results = page.getByRole("button", { name: "Back to results for “the”" });
    await expect(results).toBeVisible();
    const found = await title(page).innerText();
    await row(page, "jonah").click();
    await expect(title(page)).toContainText("Jonah");
    await back(page).click();
    await expect(title(page)).toHaveText(found);
    await results.click();
    await expect(words).toHaveValue("the");
});

test("tells the browser nothing about where the person went", async ({ page }) => {
    const before = await page.evaluate(() => [location.href, history.length]);
    await row(page, "studio").click();
    await row(page, "daniela").click();
    await page.keyboard.press("b");
    await expect(title(page)).toHaveText("Studio move");
    expect(await page.evaluate(() => [location.href, history.length])).toEqual(before);
    const kept = await page.evaluate(() =>
        JSON.stringify([history.state, Object.entries(localStorage), Object.entries(sessionStorage)]),
    );
    expect(kept).not.toMatch(/studio|daniela/i);
    await page.reload();
    await row(page, "jonah").click();
    await expect(back(page)).toHaveCount(0);
});

for (const colorScheme of ["light", "dark"] as const)
    test(`the buttons are readable and leave room for the name, ${colorScheme}`, async ({ page }) => {
        await page.emulateMedia({ colorScheme });
        await row(page, "studio").click();
        await row(page, "daniela").click();
        await expect(back(page)).toBeVisible();
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
        await page.setViewportSize({ width: 768, height: 740 });
        expect((await title(page).boundingBox())?.width).toBeGreaterThan(90);
    });
