import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { isNoise } from "./browsers.ts";

const rail = (page: Page) => page.getByRole("navigation");
const activity = (page: Page) => rail(page).getByRole("button", { name: /^Activity/ });
const list = (page: Page) => page.getByRole("list", { name: "Activity" });
const items = (page: Page) => list(page).getByRole("listitem");
const item = (page: Page, words: string) => items(page).filter({ hasText: words });
const tab = (page: Page, name: string) => page.getByRole("tab", { name: new RegExp(`^${name}`) });
const title = (page: Page) => page.getByRole("heading", { level: 2 });
const log = (page: Page) => page.getByRole("log");

const CELERY = "Soup is fine. @You can you do it without celery?";
const FOOD = "Deal. Could you check who eats what?";
const VOTED = "@You have you voted?";

let problems: string[];
test.beforeEach(async ({ page }) => {
    problems = [];
    page.on("console", (m) => m.type() === "error" && !isNoise(m.text()) && problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(e.message));
    await page.goto("/?demo");
    await expect(activity(page)).toHaveAccessibleName("Activity, 3 new");
});
test.afterEach(() => expect(problems).toEqual([]));

test("collects mentions and replies, with where each is from", async ({ page }) => {
    await activity(page).click();
    await expect(items(page)).toHaveCount(4);
    await expect(items(page).first()).toContainText(FOOD);
    await expect(item(page, FOOD)).toContainText("Replied to you");
    // Two chats are merged here, and this message came through one of them.
    await expect(item(page, FOOD)).toContainText("Nadia Haddad");
    await expect(item(page, FOOD)).toContainText("WhatsApp, Personal");
    await expect(item(page, CELERY)).toContainText("Sunday lunch");
    await expect(item(page, CELERY)).toContainText("Oskar Pereira: ");
    await expect(item(page, CELERY)).toContainText("Mentioned you");
    await expect(item(page, CELERY).getByRole("time")).toHaveAttribute("title", /\d/);
    await expect(page.getByText("Covers everything in these chats.")).toBeVisible();

    await tab(page, "Mentions").click();
    await expect(tab(page, "Mentions")).toHaveAccessibleName("Mentions 2");
    await expect(items(page)).toHaveCount(2);
    await expect(item(page, FOOD)).toHaveCount(0);
    await page.keyboard.press("ArrowRight");
    await expect(tab(page, "Replies")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(items(page)).toHaveCount(2);
    await expect(item(page, CELERY)).toHaveCount(0);
});

test("leaves chats unread until one is opened, and goes to the message", async ({ page }) => {
    await activity(page).click();
    await expect(items(page)).toHaveCount(4);
    await item(page, VOTED).getByRole("button").focus();
    await page.waitForTimeout(600);
    await expect(activity(page)).toHaveAccessibleName("Activity, 3 new");
    await expect(items(page).getByRole("img", { name: "New" })).toHaveCount(3);

    await item(page, CELERY).getByRole("button").click();
    await expect(title(page)).toContainText("Sunday lunch");
    await expect(log(page).locator("[data-found]")).toContainText("without celery?");
    await expect(log(page).locator("[data-found]")).toBeInViewport();
    await expect(activity(page)).toHaveAccessibleName("Activity, 2 new");
    await expect(item(page, CELERY).getByRole("img", { name: "New" })).toHaveCount(0);
    await expect(items(page)).toHaveCount(4);
});

test("keeps to a network or label, and back to everything", async ({ page }) => {
    await activity(page).click();
    const whatsapp = rail(page).getByRole("button", { name: /^WhatsApp/ });
    await whatsapp.click();
    await expect(page.getByRole("button", { name: /^Showing Activity in WhatsApp/ })).toBeVisible();
    await expect(items(page)).toHaveCount(2);
    await expect(tab(page, "All")).toHaveAccessibleName("All 2");
    // The merged chat is on Signal too, but its reply isn't.
    await rail(page)
        .getByRole("button", { name: /^Signal/ })
        .click();
    await expect(page.getByText("No activity")).toBeVisible();
    await expect(items(page)).toHaveCount(0);
    await rail(page)
        .getByRole("button", { name: /^Label Cabin weekend/ })
        .click();
    await expect(items(page)).toHaveCount(1);
    await expect(items(page)).toContainText(FOOD);
    await activity(page).click();
    await expect(items(page)).toHaveCount(4);
});

test("works from the keyboard", async ({ page }) => {
    await page.keyboard.press("2");
    await expect(items(page)).toHaveCount(4);
    await items(page).first().getByRole("button").focus();
    await page.keyboard.press("ArrowDown");
    await expect(item(page, CELERY).getByRole("button")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(title(page)).toContainText("Sunday lunch");
    await page.keyboard.press("Escape");
    await page.keyboard.press("f");
    await expect(page.getByRole("button", { name: /^Showing Inbox/ })).toBeVisible();
    await page.getByRole("button", { name: "Find a chat or action" }).click();
    await page.getByRole("combobox").fill("go to activity");
    await page.keyboard.press("Enter");
    await expect(items(page)).toHaveCount(4);
});

test("says when the index was cleared, and fills up again", async ({ page }) => {
    await activity(page).click();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "Clear index" }).click();
    await page.getByRole("button", { name: "Clear the index" }).click();
    await page.getByRole("dialog", { name: "Settings" }).getByRole("button", { name: "Close" }).click();
    await expect(
        page.getByText(
            "The search index of this browser was cleared. Activity comes from it, so nothing shows here until you rebuild it.",
        ),
    ).toBeVisible();
    await expect(page.getByText("No activity")).toHaveCount(0);
    await expect(items(page)).toHaveCount(0);
    await expect(activity(page)).toHaveAccessibleName("Activity");
    await page.getByRole("button", { name: "Rebuild the index" }).click();
    await expect(items(page)).toHaveCount(4);
});

test.describe("on a phone", () => {
    test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

    test("fits, passes the accessibility rules, and comes back from a chat", async ({ page }) => {
        await activity(page).tap();
        await expect(items(page)).toHaveCount(4);
        const wcag = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
        for (const colorScheme of ["light", "dark"] as const) {
            await page.emulateMedia({ colorScheme });
            expect((await new AxeBuilder({ page }).withTags(wcag).analyze()).violations).toEqual([]);
        }
        await page.setViewportSize({ width: 360, height: 740 });
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        expect(wide).toBeLessThanOrEqual(0);
        await item(page, CELERY).getByRole("button").tap();
        await expect(log(page).locator("[data-found]")).toBeInViewport();
        await page.goBack();
        await expect(items(page)).toHaveCount(4);
    });
});
