import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { command } from "./browsers.ts";

const row = (page: Page, id: string) => page.locator(`[data-chat="${id}"]`);
const box = (page: Page) => page.getByRole("textbox", { name: /^Message / });
const button = (page: Page) => page.getByRole("button", { name: /^Filter chats/ });
const pick = async (page: Page, name: string) => {
    await button(page).click();
    await page.getByRole("menuitemradio", { name, exact: true }).click();
    await expect(page.getByRole("menu")).toHaveCount(0);
};

test.beforeEach(async ({ page }) => {
    await page.goto("/?demo");
    await expect(row(page, "family")).toBeVisible();
});

test("shows unanswered chats, and lets one go after the reply when another chat opens", async ({ page }) => {
    // The other person wrote last in one of these, and the person in the other.
    await expect(row(page, "studio")).toBeVisible();
    await row(page, "studio").click();
    await box(page).fill("Mine is the last word");
    await box(page).press("Control+Enter");
    await row(page, "family").click();
    await pick(page, "Unanswered");
    await expect(button(page)).toHaveAccessibleName("Filter chats: Unanswered");
    await expect(row(page, "family")).toBeVisible();
    await expect(row(page, "ingrid")).toBeVisible();
    await expect(row(page, "studio")).toHaveCount(0);

    await box(page).fill("Soup it is");
    await box(page).press("Control+Enter");
    await expect(page.getByRole("log").getByText("Soup it is")).toBeVisible();
    await expect(row(page, "family")).toBeVisible();
    await row(page, "ingrid").click();
    await expect(row(page, "family")).toHaveCount(0);
});

test("combines unanswered with the kind of chat, and clears both from the list's own button", async ({ page }) => {
    await pick(page, "Unanswered");
    await pick(page, "Groups");
    await expect(button(page)).toHaveAccessibleName("Filter chats: Unanswered, groups");
    await expect(row(page, "family")).toBeVisible();
    await expect(row(page, "ingrid")).toHaveCount(0);
    await pick(page, "Direct chats");
    await expect(row(page, "family")).toHaveCount(0);
    await expect(row(page, "ingrid")).toBeVisible();
    // The filter stays inside a network, and goes with the way back to the whole inbox.
    const lists = page.getByRole("navigation");
    await lists.getByRole("button", { name: /^Signal/ }).click();
    await expect(button(page)).toHaveAccessibleName("Filter chats: Unanswered, direct chats");
    await lists.getByRole("button", { name: /^Inbox/ }).click();
    await expect(button(page)).toHaveAccessibleName("Filter chats");
    await expect(row(page, "family")).toBeVisible();
});

test("shows chats with a draft, says when there are none, and is off after a reload", async ({ page }) => {
    await pick(page, "Drafts");
    await expect(page.getByText("No chats match", { exact: true })).toBeVisible();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.getByRole("button", { name: "Clear the filter" }).click();
    await row(page, "studio").click();
    await box(page).fill("Half a thought");
    await row(page, "family").click();
    await box(page).fill("   ");
    await row(page, "ingrid").click();
    await command(page, "k");
    await page.getByRole("combobox").fill("chats with drafts");
    await page.keyboard.press("Enter");
    // The open chat stays, as in the unread list.
    await expect(page.locator("[data-chat]")).toHaveCount(2);
    await expect(row(page, "studio")).toContainText("Half a thought");
    await expect(row(page, "ingrid")).toBeVisible();
    await page.reload();
    await expect(row(page, "family")).toBeVisible();
    await expect(button(page)).toHaveAccessibleName("Filter chats");
});

test("a long filter name leaves the list's name and the button in view on a small phone", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await pick(page, "Unanswered");
    await pick(page, "Direct chats");
    await expect(page.getByRole("button", { name: "Showing Inbox. Change" })).toBeInViewport({ ratio: 1 });
    await expect(button(page)).toBeInViewport({ ratio: 1 });
    await button(page).click();
    await expect(page.getByRole("menu")).toBeInViewport({ ratio: 1 });
    expect((await new AxeBuilder({ page }).include(".menu").disableRules(["region"]).analyze()).violations).toEqual([]);
});
