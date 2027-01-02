import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { command, isNoise, mod } from "./browsers.ts";

const row = (page: Page, id: string) => page.locator(`[data-chat="${id}"]`);
const list = (page: Page) => page.getByRole("region", { name: "Chats", exact: true });
const all = (page: Page) => page.getByRole("checkbox", { name: /^Select all/ });
const actions = (page: Page) => page.getByRole("group", { name: "Change the selected chats" });
const counted = (page: Page, n: number) => expect(list(page).getByText(`${n} selected`)).toBeVisible();
const title = (page: Page) => page.getByRole("main").getByRole("heading", { level: 2 });

let problems: string[];
test.beforeEach(async ({ page }) => {
    problems = [];
    page.on("console", (m) => m.type() === "error" && !isNoise(m.text()) && problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(e.message));
    await page.goto("/?demo");
    await expect(row(page, "studio")).toBeVisible();
});
test.afterEach(() => expect(problems).toEqual([]));

test("picks chats without opening them, and archives them together", async ({ page }) => {
    const before = await row(page, "daniela").boundingBox();
    await list(page).getByRole("button", { name: "Select chats" }).click();
    await expect(all(page)).toBeFocused();
    // Nothing moves away from under the pointer.
    expect((await row(page, "daniela").boundingBox())?.y).toBe(before?.y);
    await expect(actions(page).getByRole("button", { name: "Archive" })).toHaveAttribute("aria-disabled", "true");
    await row(page, "daniela").click();
    await row(page, "eunji").click();
    await counted(page, 2);
    await expect(row(page, "eunji")).toBeChecked();
    await expect(
        row(page, "eunji")
            .getByLabel("Marked unread")
            .or(row(page, "eunji").getByLabel(/unread$/)),
    ).toBeVisible();
    await expect(title(page)).toHaveCount(0);
    await actions(page).getByRole("button", { name: "Archive" }).click();
    await expect(row(page, "daniela")).toHaveCount(0);
    await expect(row(page, "eunji")).toHaveCount(0);
    await expect(actions(page)).toHaveCount(0);
    await expect(page.locator("[data-chat]:focus")).toHaveCount(1);
    await expect(page.getByText("Archived 2 chats")).toBeVisible();
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(row(page, "daniela")).toBeVisible();
    await expect(row(page, "eunji")).toBeVisible();
});

test("picks with a modifier and with Shift, and clicks open chats again afterwards", async ({ page }) => {
    await row(page, "studio").click({ modifiers: [mod(page)] });
    await expect(title(page)).toHaveCount(0);
    await row(page, "jonah").click({ modifiers: ["Shift"] });
    await counted(page, 4);
    await row(page, "kavya").click({ modifiers: [mod(page)] });
    await counted(page, 3);
    // A pinned chat is picked like the others.
    await row(page, "family").click();
    await expect(row(page, "family")).toBeChecked();
    expect(await page.evaluate(() => getSelection()?.toString())).toBe("");
    await page.keyboard.press("Escape");
    await expect(actions(page)).toHaveCount(0);
    await row(page, "kavya").click();
    await expect(title(page)).toHaveText("Kavya Rao");
});

test("works with the keyboard alone", async ({ page }) => {
    await row(page, "studio").focus();
    await page.keyboard.press("x");
    await page.keyboard.press("Shift+ArrowDown");
    await page.keyboard.press("Shift+ArrowDown");
    await counted(page, 3);
    await page.keyboard.press("Shift+ArrowUp");
    await counted(page, 2);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Space");
    await counted(page, 3);
    await expect(row(page, "jonah")).toBeChecked();
    // These are for one chat, so they do nothing now.
    for (const key of ["p", "j", "r"]) await page.keyboard.press(key);
    await counted(page, 3);
    await expect(title(page)).toHaveCount(0);
    await page.keyboard.press("m");
    await expect(row(page, "studio").getByLabel("Muted")).toBeVisible();
    await expect(row(page, "daniela").getByLabel("Muted")).toBeVisible();
    await expect(row(page, "kavya").getByLabel("Muted")).toHaveCount(0);
    await expect(row(page, "jonah").getByLabel("Muted")).toBeVisible();
    await page.locator("[data-chat]:focus").press("x");
    await command(page, "a");
    await expect(all(page)).toBeChecked();
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-chat]:focus")).toHaveCount(1);
});

test("picks all of the open list only, and stops when another list opens", async ({ page }) => {
    await page.keyboard.press("f");
    const shown = await page.locator("[data-chat]").count();
    await page.keyboard.press("x");
    await all(page).click();
    await counted(page, shown);
    await page.getByRole("group", { name: "Show" }).getByRole("button", { name: "Low priority" }).click();
    await expect(actions(page)).toHaveCount(0);
    await page
        .getByRole("group", { name: "Show" })
        .getByRole("button", { name: /^Inbox/ })
        .click();
    await page.keyboard.press("f");
    await page.keyboard.press("x");
    await all(page).click();
    await actions(page).getByRole("button", { name: "Mark as read" }).click();
    await expect(page.locator("[data-chat]")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Inbox", exact: true })).toBeFocused();
    await expect(page.getByText(`Marked ${shown} chats as read`)).toBeVisible();
});

test("the menu of a picked chat is for all that are picked", async ({ page }) => {
    await row(page, "studio").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Select" }).click();
    await row(page, "kavya").click();
    await row(page, "kavya").click({ button: "right" });
    await expect(page.getByRole("menuitem")).toHaveCount(4);
    await page.getByRole("menuitem", { name: "Low priority" }).click();
    await expect(row(page, "studio")).toHaveCount(0);
    await expect(row(page, "kavya")).toHaveCount(0);
});

for (const colorScheme of ["light", "dark"] as const) {
    test(`is readable while chats are picked, ${colorScheme}`, async ({ page }) => {
        await page.emulateMedia({ colorScheme });
        await row(page, "studio").click({ modifiers: [mod(page)] });
        await row(page, "family").click();
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    });
}
