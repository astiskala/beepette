import { expect, test, type Page } from "@playwright/test";
import { command, isNoise } from "./browsers.ts";

const row = (page: Page, id: string) => page.locator(`[data-chat="${id}"]`);
const log = (page: Page) => page.getByRole("log");
const box = (page: Page) => page.getByRole("textbox", { name: /^Message / });
const dialog = (page: Page, name: string) => page.getByRole("dialog", { name });
/** The chat that is open, by its row in the list. */
const current = (page: Page) => page.locator('[data-chat][aria-current="true"]');

let problems: string[];
test.beforeEach(async ({ page }) => {
    problems = [];
    page.on("console", (m) => m.type() === "error" && !isNoise(m.text()) && problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(e.message));
    await page.goto("/?demo");
    await expect(row(page, "family")).toBeVisible();
});
test.afterEach(() => expect(problems).toEqual([]));

test("Alt and the arrows go through the chats while writing, and with Shift through the unread ones", async ({
    page,
}) => {
    const ids = await page.locator("[data-chat]").evaluateAll((all) => all.map((x) => (x as HTMLElement).dataset.chat));
    const [first = "", second = ""] = ids;
    await row(page, first).click();
    await box(page).fill("Half a thought");
    await page.keyboard.press("Alt+ArrowDown");
    await expect(current(page)).toHaveAttribute("data-chat", second);
    await expect(box(page)).toBeFocused();
    await page.keyboard.press("Alt+ArrowUp");
    await expect(current(page)).toHaveAttribute("data-chat", first);
    await expect(box(page)).toHaveValue("Half a thought");

    const unread = page
        .locator("[data-chat]")
        .filter({ has: page.getByLabel(/unread$/) })
        .filter({ hasNot: page.getByLabel("Muted") });
    const next = await unread.evaluateAll((all) => all.map((x) => (x as HTMLElement).dataset.chat));
    const wanted = next.find((id) => id !== first);
    expect(wanted).toBeDefined();
    await page.keyboard.press("Alt+Shift+ArrowDown");
    await expect(current(page)).toHaveAttribute("data-chat", wanted ?? "");
});

test("a slash searches all chats, and the shortcut with Shift only the open one", async ({ page }) => {
    const search = dialog(page, "Search messages");
    await command(page, "Shift+f");
    await expect(search).toBeVisible();
    await expect(search.getByRole("checkbox")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await row(page, "studio").click();
    await page.keyboard.press("/");
    await expect(search.getByRole("checkbox")).not.toBeChecked();
    await expect(search.getByRole("combobox")).toHaveValue("");
    await page.keyboard.press("Escape");
    // The browser reports the closing a moment later, which would close a dialog opened before then.
    await expect(page.locator("dialog")).toHaveCount(0);
    await command(page, "Shift+f");
    await expect(search.getByRole("checkbox")).toBeChecked();
});

test("the shortcuts open and close while writing, and a slash is still a slash", async ({ page }) => {
    await row(page, "studio").click();
    await box(page).fill("");
    await page.keyboard.press("/");
    await expect(box(page)).toHaveValue("/");
    await command(page, "/");
    await expect(dialog(page, "Shortcuts")).toBeVisible();
    await command(page, "/");
    await expect(dialog(page, "Shortcuts")).toHaveCount(0);
});

test("Z undoes archiving while that is offered", async ({ page }) => {
    await row(page, "studio").click();
    await page.keyboard.press("e");
    await expect(row(page, "studio")).toHaveCount(0);
    await page.keyboard.press("z");
    await expect(row(page, "studio")).toBeVisible();
    await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);
});

test("the message in focus takes a reaction, and is only deleted after asking", async ({ page }) => {
    await row(page, "chidi").click();
    const mine = log(page).locator("[data-msg]").filter({ hasText: "Save me a seat" });
    await mine.focus();
    await page.keyboard.press("Delete");
    await expect(dialog(page, "Delete message")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog(page, "Delete message")).toHaveCount(0);
    await expect(mine).toBeFocused();
    await page.keyboard.press("+");
    await expect(page.getByRole("dialog", { name: "Choose a reaction" })).toBeVisible();
});

test("the network of a merged chat and struck words have keys that no browser keeps", async ({ page }) => {
    await row(page, "merged-nadia").click();
    await box(page).fill("gone");
    await box(page).selectText();
    await command(page, "Shift+x");
    await expect(box(page)).toHaveValue("~~gone~~");
    await command(page, "Shift+s");
    await expect(page.getByRole("menuitemradio").first()).toBeVisible();
});

test("Shift+F forwards the message in focus, and F alone shows only unread chats", async ({ page }) => {
    await row(page, "chidi").click();
    await log(page).locator("[data-msg]").filter({ hasText: "Save me a seat" }).focus();
    await page.keyboard.press("Shift+f");
    await expect(dialog(page, "Forward a message")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog(page, "Forward a message")).toHaveCount(0);
    await expect(row(page, "chidi")).toBeVisible();
    await page.keyboard.press("f");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(row(page, "jonah")).toHaveCount(0);
});

test("L moves the open chat to low priority and back", async ({ page }) => {
    await row(page, "studio").click();
    await page.keyboard.press("l");
    await expect(row(page, "studio")).toHaveCount(0);
    await page.keyboard.press("l");
    await expect(row(page, "studio")).toBeVisible();
});
