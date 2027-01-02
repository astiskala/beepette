import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { isNoise } from "./browsers.ts";

const rail = (page: Page) => page.getByRole("navigation");
const outbox = (page: Page) => rail(page).getByRole("button", { name: /^Outbox/ });
const list = (page: Page) => page.getByRole("list", { name: "Messages that haven't arrived" });
const item = (page: Page, words: string) => list(page).getByRole("listitem").filter({ hasText: words });
const log = (page: Page) => page.getByRole("log");
const button = (page: Page, name: string, words: string) =>
    item(page, words).getByRole("button", { name: `${name}: ${words}` });

const UNCERTAIN = "Can I bring it in on Monday?";
const BEHIND = "The back brake squeals too";
const HELD = "The 14th at ten, please";
const FAILED = "Yes, come by any evening";

let problems: string[];
test.beforeEach(async ({ page }) => {
    problems = [];
    page.on("console", (m) => m.type() === "error" && !isNoise(m.text()) && problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(e.message));
    await page.goto("/?demo");
    await outbox(page).click();
    await expect(list(page)).toBeVisible();
});
test.afterEach(() => expect(problems).toEqual([]));

test("says where each message was going and why it isn't there", async ({ page }) => {
    await expect(outbox(page)).toHaveAccessibleName(/4 not arrived/);
    await expect(list(page).getByRole("listitem")).toHaveCount(4);

    await expect(item(page, UNCERTAIN)).toContainText("Bike shop");
    await expect(item(page, UNCERTAIN)).toContainText("WhatsApp, Personal");
    await expect(item(page, UNCERTAIN)).toContainText("May not be sent");
    await expect(item(page, UNCERTAIN)).toContainText("it may arrive twice");

    await expect(item(page, BEHIND)).toContainText("Behind an earlier message");
    await expect(button(page, "Try again", BEHIND)).toHaveCount(0);

    await expect(item(page, HELD)).toContainText("Google Messages");
    await expect(item(page, HELD)).toContainText("Held by Beeper");
    // Beeper has it, so nothing here can send or drop it.
    await expect(item(page, HELD).getByRole("button")).toHaveCount(1);

    await expect(item(page, FAILED)).toContainText("Not sent");
    await expect(item(page, FAILED)).toContainText("Beepette closed before it was sent.");
});

test("marks only the chosen message current when several belong to one chat", async ({ page }) => {
    for (const words of [UNCERTAIN, BEHIND]) {
        await item(page, words)
            .getByRole("button", { name: /Bike shop/ })
            .click();
        await expect(log(page).locator("[data-found]")).toContainText(words);
        await expect(list(page).locator("[aria-current]")).toHaveCount(1);
        await expect(item(page, words).locator("[aria-current]")).toHaveAttribute("aria-current", "true");
    }
});

test("goes to the message in its chat", async ({ page }) => {
    await item(page, FAILED)
        .getByRole("button", { name: /Jonah Whitlock/ })
        .click();
    await expect(page.getByRole("main").getByRole("heading", { level: 2 })).toContainText("Jonah");
    await expect(log(page).locator("[data-msg]").filter({ hasText: FAILED })).toBeInViewport();
});

test("nothing leaves by itself, and what is behind follows once the one before it is sent", async ({ page }) => {
    await page.waitForTimeout(1500);
    await expect(item(page, UNCERTAIN)).toContainText("May not be sent");
    await expect(item(page, BEHIND)).toContainText("Behind an earlier message");

    await button(page, "Try again", UNCERTAIN).click();
    await expect(item(page, UNCERTAIN)).toHaveCount(0);
    await expect(item(page, BEHIND)).toHaveCount(0);
    await expect(outbox(page)).toHaveAccessibleName(/2 not arrived/);
    await expect(list(page).getByRole("listitem")).toHaveCount(2);
});

test("deleting one leaves the others, and lets the next go", async ({ page }) => {
    await button(page, "Delete", FAILED).click();
    await expect(item(page, FAILED)).toHaveCount(0);
    await expect(list(page).getByRole("listitem")).toHaveCount(3);
    await button(page, "Delete", UNCERTAIN).click();
    await expect(list(page).getByRole("listitem")).toHaveCount(1);
    await expect(item(page, HELD)).toBeVisible();
});

test("has a place in the navigation only while something is in it or it is open", async ({ page }) => {
    await rail(page)
        .getByRole("button", { name: /^Messenger/ })
        .click();
    await page.getByRole("button", { name: /^Showing Inbox/ }).click();
    await page.getByRole("menuitemradio", { name: /^Outbox/ }).click();
    await expect(list(page).getByRole("listitem")).toHaveCount(1);
    await button(page, "Delete", FAILED).click();
    // The last one of this network is gone, and the list stays open.
    await expect(page.getByText("Nothing is waiting")).toBeVisible();
    const switcher = page.getByRole("button", { name: /^Showing Outbox/ });
    await expect(switcher).toBeFocused();

    await switcher.click();
    await page.getByRole("menuitemradio", { name: "Inbox" }).click();
    await page.getByRole("button", { name: /^Showing Inbox/ }).click();
    await expect(page.getByRole("menuitemradio", { name: "Inbox" })).toBeVisible();
    await expect(page.getByRole("menuitemradio", { name: /^Outbox/ })).toHaveCount(0);
});

test("works from the keyboard", async ({ page }) => {
    await page.keyboard.press("1");
    await expect(list(page)).toHaveCount(0);
    await page.keyboard.press("7");
    await expect(list(page)).toBeVisible();

    const rows = list(page).locator("[data-unsent]");
    await rows.first().focus();
    await page.keyboard.press("ArrowDown");
    await expect(rows.nth(1)).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(rows.first()).toBeFocused();

    // The one that takes its place gets the focus, so the next can be settled without starting over.
    await button(page, "Delete", FAILED).focus();
    await page.keyboard.press("Enter");
    await expect(item(page, FAILED)).toHaveCount(0);
    await expect(item(page, HELD).locator("[data-unsent]")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("main").getByRole("heading", { level: 2 })).toContainText("Osei Dental");
});

for (const colorScheme of ["light", "dark"] as const) {
    test(`is readable and fits a phone, ${colorScheme}`, async ({ page }) => {
        await page.emulateMedia({ colorScheme });
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
        await page.setViewportSize({ width: 360, height: 740 });
        await expect(outbox(page)).toBeVisible();
        await expect(item(page, FAILED)).toBeVisible();
        // The page's outline is the same as in a small window on a computer.
        const wcag = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
        expect((await new AxeBuilder({ page }).withTags(wcag).analyze()).violations).toEqual([]);
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        expect(wide).toBeLessThanOrEqual(0);
        await item(page, FAILED)
            .getByRole("button", { name: /Jonah Whitlock/ })
            .click();
        await expect(log(page).locator("[data-msg]").filter({ hasText: FAILED })).toBeInViewport();
        await page.getByRole("button", { name: "Back to chats" }).click();
        await expect(list(page)).toBeVisible();
    });
}
