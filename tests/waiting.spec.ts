import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const row = (page: Page, id: string) => page.locator(`[data-chat="${id}"]`);
const checking = (page: Page) => page.getByRole("main").getByText("Checking for new messages");

for (const [name, width] of [
    ["beside the list", 1280],
    ["on a phone", 390],
] as const) {
    test(`an open chat shows that it may not be up to date, ${name}`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        await page.goto("/?demo=connecting");
        await row(page, "studio").click();
        await expect(checking(page)).toBeVisible();
        // The outline of the page differs on a phone, where the lists are elsewhere.
        expect(
            (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze()).violations,
        ).toEqual([]);
    });
}

test("a chat that is up to date says where it is", async ({ page }) => {
    await page.goto("/?demo");
    await row(page, "studio").click();
    // Longer than it takes for the sign to show.
    await page.waitForTimeout(700);
    await expect(checking(page)).toHaveCount(0);
});

test("an empty list doesn't claim to be complete before it is", async ({ page }) => {
    await page.goto("/?demo=connecting");
    await expect(row(page, "studio")).toBeVisible();
    await page.keyboard.press("5");
    const list = page.getByRole("region", { name: "Chats" });
    await expect(list.getByRole("button", { name: /^Showing Snoozed/ })).toBeVisible();
    await expect(list.getByText("Nothing snoozed")).toHaveCount(0);
});

test("the sign to wait fades instead of turning for those who want less motion", async ({ page }) => {
    const motion = () =>
        page
            .getByRole("main")
            .locator(".animate-spin")
            .first()
            .evaluate((el) => {
                const { animationName, animationDuration } = getComputedStyle(el);
                return `${animationName} ${animationDuration}`;
            });
    await page.goto("/?demo=connecting");
    await row(page, "studio").click();
    await expect(checking(page)).toBeVisible();
    expect(await motion()).toBe("spin 1s");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect.poll(motion).toBe("pulse 2s");
});
