import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { command } from "./browsers.ts";

const row = (page: Page, id: string) => page.locator(`[data-chat="${id}"]`);
const log = (page: Page) => page.getByRole("log");
const dialog = (page: Page) => page.getByRole("dialog", { name: "Search messages" });

test.beforeEach(async ({ page }) => {
    await page.goto("/?demo");
    await expect(row(page, "family")).toBeVisible();
});

test("finds a message in any chat and goes to it", async ({ page }) => {
    await command(page, "Shift+f");
    await expect(dialog(page)).toContainText(/Covers [\d,.\s]+ messages/);
    await page.getByRole("combobox", { name: "Search messages" }).fill("celery");
    const hit = dialog(page).getByRole("option");
    await expect(hit).toHaveCount(1);
    await expect(hit).toContainText("Sunday lunch");
    await expect(hit.locator("mark")).toHaveText("celery");
    expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id)).toEqual([]);
    await page.keyboard.press("Enter");
    await expect(dialog(page)).toHaveCount(0);
    await expect(log(page).locator("[data-found]")).toContainText("without celery");
    await expect(log(page).locator("[data-found]")).toBeInViewport();
});

test("loads older messages until the found one is there, and stays on it", async ({ page }) => {
    await row(page, "family").click();
    await page.getByRole("button", { name: "Search this chat" }).click();
    await expect(dialog(page).getByRole("checkbox", { name: "Only in Sunday lunch" })).toBeChecked();
    await expect(dialog(page)).toContainText("Covers this whole chat");
    await page.getByRole("combobox", { name: "Search messages" }).fill("a");
    await expect(dialog(page).getByRole("option").nth(5)).toBeVisible();
    const last = dialog(page).getByRole("option").last();
    await last.scrollIntoViewIfNeeded();
    await last.click();
    const found = log(page).locator("[data-found]");
    await expect(found).toBeInViewport();
    await page.waitForTimeout(600);
    await expect(found).toBeInViewport();
    // Another chat opens at its end as usual.
    await row(page, "studio").click();
    await expect(log(page).getByText("Crates. They stack")).toBeInViewport();
    await expect(found).toHaveCount(0);
});

test("the palette hands its words over to the message search", async ({ page }) => {
    await command(page, "k");
    await page.getByRole("combobox").fill("ferry");
    await page.getByRole("option", { name: "Search messages for “ferry”" }).click();
    await expect(page.getByRole("combobox", { name: "Search messages" })).toHaveValue("ferry");
    await expect(dialog(page).getByRole("option")).toContainText("Nadia Haddad");
});

test("says so when nothing matches", async ({ page }) => {
    await command(page, "Shift+f");
    await page.getByRole("combobox", { name: "Search messages" }).fill("zzzz");
    await expect(dialog(page)).toContainText("No message with those words");
    await expect(dialog(page).getByText("No message with those words", { exact: true })).toBeInViewport({ ratio: 1 });
});

test("shows requests in their own list, and only there", async ({ page }) => {
    await expect(row(page, "stranger")).toHaveCount(0);
    await page.getByRole("button", { name: "Requests, 3 waiting" }).click();
    await expect(row(page, "stranger")).toBeVisible();
    await expect(page.locator("[data-chat]")).toHaveCount(3);
});

test("marks where new messages start, and it stays after they are read", async ({ page }) => {
    await row(page, "studio").click();
    const line = log(page).getByRole("separator", { name: "New messages" });
    await expect(line).toHaveCount(1);
    const order = await log(page).evaluate((el) => {
        const at = (s: string) => (el as HTMLElement).innerText.indexOf(s);
        return at("The van is booked") < at("New") && at("New") < at("Do we need boxes");
    });
    expect(order).toBe(true);
    await row(page, "jonah").click();
    await expect(line).toHaveCount(0);
});

test("shows calls, disappearing messages and reactions the way Beeper does", async ({ page }) => {
    await expect(row(page, "board")).toContainText("Zofia reacted 👍 to “Fine");
    await row(page, "eunji").click();
    await expect(log(page).getByText("Video call", { exact: true })).toBeVisible();
    await expect(log(page).getByLabel("Disappearing message")).toBeVisible();
});

test("shows pictures of people, and initials for those without one", async ({ page }) => {
    const faces = page.locator("[data-chat] img[src^='blob:']");
    await expect(faces.first()).toBeVisible();
    expect(await faces.first().evaluate((i) => (i as HTMLImageElement).naturalWidth)).toBe(128);
    await expect(page.locator("[data-chat] .face").first()).toBeVisible();
    await row(page, "studio").click();
    await expect(log(page).locator("img[src^='blob:']").first()).toBeVisible();
});

test("changing scope immediately retires the old hits, even before search runs", async ({ page }) => {
    await row(page, "studio").click();
    await page.keyboard.press("/");
    const search = dialog(page);
    const input = search.getByRole("combobox");
    await input.fill("celery");
    await expect(search.getByRole("option")).toHaveCount(1);
    await page.clock.install();
    await page.clock.pauseAt(new Date(Date.now() + 2000));
    await search.getByRole("checkbox").check();
    await expect(search.getByRole("option")).toHaveCount(0);
    await input.press("Enter");
    await expect(search).toBeVisible();
    await page.clock.resume();
    await expect(search.getByRole("status")).toContainText("No message");
    await search.getByRole("button", { name: "Clear search" }).click();
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("");
    await search.getByRole("button", { name: "Close search" }).click();
    await expect(search).toHaveCount(0);
});

test("a queued close from a previous opening leaves a reopened dialog usable", async ({ page }) => {
    await command(page, "Shift+f");
    await dialog(page).evaluate((element) => {
        const d = element as HTMLDialogElement;
        d.close();
        d.showModal();
    });
    await page.getByRole("combobox", { name: "Search messages" }).fill("celery");
    await expect(dialog(page).getByRole("status")).toContainText("1 result.");
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
});

test("the chat finder clears in place and opens the snoozed list", async ({ page }) => {
    await command(page, "k");
    const field = page.getByRole("combobox");
    await field.fill("東京 🌿");
    await page.getByRole("button", { name: "Clear search" }).click();
    await expect(field).toBeFocused();
    await expect(field).toHaveValue("");
    await field.fill("go to snoozed");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Snoozed", exact: true })).toBeVisible();
    await command(page, "k");
    await page.getByRole("button", { name: "Close search" }).click();
    await expect(field).toHaveCount(0);
});
