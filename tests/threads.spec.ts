import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const row = (page: Page, id: string) => page.locator(`[data-chat="${id}"]`);
const log = (page: Page) => page.getByRole("log", { name: /^Messages with/ });
const panel = (page: Page) => page.getByRole("complementary", { name: "Thread" });
const link = (page: Page) => page.getByRole("button", { name: /^Open the thread with 3 replies/ });
const message = (page: Page, text: string) => log(page).locator("[data-msg]").filter({ hasText: text }).last();

test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/?demo");
    await row(page, "board").click();
});

test("opens a thread beside the chat, with only its own messages", async ({ page }) => {
    await expect(link(page)).toHaveAccessibleName("Open the thread with 3 replies, last from Zofia, You and Soren");
    await link(page).click();
    await expect(panel(page).locator("[data-msg]")).toHaveCount(4);
    await expect(panel(page)).toContainText("3 replies, Board game night on Discord");
    await expect(panel(page)).not.toContainText("arcade machines");
    await expect(panel(page).getByTitle("Go to the message")).toHaveCount(0);
    // The chat keeps every message, and its own composer.
    await expect(message(page, "I can, if someone brings chairs")).toHaveCount(1);
    await expect(page.getByRole("textbox", { name: /^Message / })).toHaveCount(1);
    expect((await log(page).boundingBox())?.width).toBeGreaterThanOrEqual(360);
    expect((await new AxeBuilder({ page }).include("aside[aria-label=Thread]").analyze()).violations).toEqual([]);
});

const inThread = (page: Page) => page.getByRole("textbox", { name: "Reply in this thread on Discord" });
const inChat = (page: Page) => page.getByRole("textbox", { name: /^Message / });

test("replies in a thread, and keeps that apart from what is written in the chat", async ({ page }) => {
    await inChat(page).fill("For everyone");
    await link(page).click();
    await expect(panel(page).getByText("Who can host in January?")).toHaveCount(2);
    await inThread(page).fill("I'll bring **crisps**");
    await expect(inChat(page)).toHaveValue("For everyone");
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(inThread(page)).toHaveValue("");
    await expect(inChat(page)).toHaveValue("For everyone");
    const sent = panel(page).locator("[data-msg]").last();
    await expect(sent).toContainText("I'll bring crisps");
    await expect(sent).toBeInViewport();
    await expect(panel(page)).toContainText("4 replies");
    // The chat shows it too, as a reply to the start of the thread.
    await expect(message(page, "I'll bring crisps").getByTitle("Go to the message")).toContainText("Zofia");
    await expect(page.getByRole("button", { name: /^Open the thread with 4 replies/ })).toBeVisible();
});

test("keeps a thread's draft with its files, and lists it among the drafts", async ({ page }) => {
    await link(page).click();
    await inThread(page).fill("Not sure yet");
    await panel(page)
        .getByLabel("Files to attach")
        .setInputFiles({ name: "list.txt", mimeType: "text/plain", buffer: Buffer.from("list") });
    await expect(panel(page).getByRole("list", { name: "Attached files" })).toContainText("list.txt");
    await expect(page.getByRole("list", { name: "Attached files" })).toHaveCount(1);
    await inThread(page).press("Escape");
    await expect(panel(page)).toHaveCount(0);
    await row(page, "studio").click();
    await expect(row(page, "board")).toContainText("Draft: Not sure yet");
    await page.getByRole("button", { name: /^Filter/ }).click();
    await page.getByRole("menuitemradio", { name: "Drafts" }).click();
    await page.keyboard.press("Escape");
    await expect(row(page, "board")).toContainText("To a thread on Discord");
    await row(page, "board").click();
    await expect(inThread(page)).toHaveValue("Not sure yet");
    await expect(panel(page).getByRole("list", { name: "Attached files" })).toContainText("list.txt");
    await page.getByRole("button", { name: "Discard the draft to Board game night" }).click();
    await expect(inThread(page)).toHaveValue("");
});

test("starts a thread by keyboard and from the menu, where the network has threads", async ({ page }) => {
    await message(page, "arcade machines").focus();
    await page.keyboard.press("t");
    await expect(inThread(page)).toBeFocused();
    await expect(panel(page)).toContainText("0 replies");
    await inThread(page).press("Escape");
    await expect(panel(page)).toHaveCount(0);
    await message(page, "arcade machines").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Reply in thread" }).click();
    await expect(inThread(page)).toBeFocused();
    await page.keyboard.type("Let's go before that");
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(page.getByRole("button", { name: "Open the thread with 1 reply, last from You" })).toBeVisible();
    await row(page, "studio").click();
    await message(page, "Do we need boxes").click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: "Copy text" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Reply in thread" })).toHaveCount(0);
});

test("replies to the thread as a whole, and reacts there and in the chat alike", async ({ page }) => {
    await link(page).click();
    const reply = panel(page).locator("[data-msg]").filter({ hasText: "I can, if someone brings chairs" });
    await reply.hover();
    await expect(reply.getByRole("button", { name: /^Reply to/ })).toHaveCount(0);
    await reply.click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: "Reply", exact: true })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(panel(page)).toBeVisible();
    await reply.getByRole("button", { name: /^React to/ }).click();
    await page.getByRole("dialog", { name: "Choose a reaction" }).getByRole("button", { name: "👍" }).first().click();
    await expect(reply.getByRole("button", { name: /^👍, 1/ })).toBeVisible();
    await expect(
        message(page, "I can, if someone brings chairs").getByRole("button", { name: /^👍, 1/ }),
    ).toBeVisible();
});

test("works by keyboard, and gives the focus back", async ({ page }) => {
    const reply = message(page, "Then it's settled");
    await reply.focus();
    await page.keyboard.press("t");
    const inside = panel(page).locator("[data-msg]");
    await expect(inside.last()).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(inside.nth(2)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(panel(page)).toHaveCount(0);
    await expect(reply).toBeFocused();
    // This network has no threads.
    await row(page, "studio").click();
    await message(page, "Do we need boxes").focus();
    await page.keyboard.press("t");
    await expect(panel(page)).toHaveCount(0);
});

test("leads from a thread to the message in the chat", async ({ page }) => {
    await link(page).click();
    await panel(page).locator("[data-msg]").first().click({ button: "right" });
    await page.getByRole("menuitem", { name: "Show in chat" }).click();
    await expect(log(page).locator("[data-found]")).toContainText("Who can host in January?");
    await expect(panel(page)).toBeVisible();
});

test("says when the start of a thread isn't loaded, and loads it", async ({ page }) => {
    await message(page, "Found it!").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Open thread" }).click();
    await expect(panel(page)).toContainText("1 reply loaded");
    await expect(panel(page).getByRole("textbox")).toHaveCount(0);
    await expect(panel(page).getByRole("status")).toContainText("earlier replies may be missing");
    const more = panel(page).getByRole("button", { name: "Show older messages" });
    await more.click();
    await expect(panel(page).locator("[data-msg]")).toHaveCount(2);
    await expect(more).toHaveCount(0);
});

test("takes the place of the details, and closes with the chat", async ({ page }) => {
    const details = page.getByRole("complementary", { name: "Details" });
    const button = page.getByRole("button", { name: "Details", exact: true });
    await button.click();
    await expect(details).toBeVisible();
    await link(page).click();
    await expect(details).toHaveCount(0);
    await expect(button).toHaveAttribute("aria-pressed", "false");
    await button.click();
    await expect(details).toBeVisible();
    await expect(panel(page)).toHaveCount(0);
    await link(page).click();
    await row(page, "studio").click();
    await expect(panel(page)).toHaveCount(0);
    await row(page, "board").click();
    await expect(log(page)).toBeVisible();
    await expect(panel(page)).toHaveCount(0);
});

test("lies on top of the chat where there is no room beside it", async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 700 });
    await link(page).click();
    const sheet = page.getByRole("dialog", { name: "Thread" });
    await expect(sheet.locator("[data-msg]")).toHaveCount(4);
    await sheet.locator("[data-msg]").nth(1).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Show in chat" }).click();
    await expect(sheet).toHaveCount(0);
    await expect(log(page).locator("[data-found]")).toContainText("I can, if someone brings chairs");
});
