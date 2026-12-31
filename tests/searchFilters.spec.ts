import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { command, isNoise } from "./browsers.ts";

const dialog = (page: Page) => page.getByRole("dialog", { name: "Search messages" });
const hits = (page: Page) => page.getByRole("listbox", { name: "Results" }).getByRole("option");
const words = (page: Page) => page.getByRole("combobox", { name: "Search messages" });
const kind = (page: Page, name: string) => dialog(page).getByRole("button", { name, exact: true });
const filters = (page: Page) => dialog(page).getByRole("button", { name: /^Filters/ });

let problems: string[];
test.beforeEach(async ({ page }) => {
    problems = [];
    page.on("console", (m) => m.type() === "error" && !isNoise(m.text()) && problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(e.message));
    await page.goto("/?demo");
    await expect(page.locator('[data-chat="family"]')).toBeVisible();
    await command(page, "Shift+f");
    await filters(page).click();
});
test.afterEach(() => expect(problems).toEqual([]));

test("finds files without any words, and goes to one", async ({ page }) => {
    await kind(page, "Photos").click();
    await expect(hits(page)).toHaveCount(1);
    await expect(hits(page)).toContainText("Photo");
    await kind(page, "Voice messages").click();
    await expect(hits(page)).toHaveCount(2);
    await words(page).fill("booking");
    await expect(dialog(page).getByRole("status")).toContainText("No message fits.");
    await kind(page, "Files").click();
    await expect(hits(page)).toHaveCount(1);
    await words(page).press("Enter");
    await expect(page.getByRole("log").locator("[data-found]")).toContainText("cabin-booking.pdf");

    // Going back to the results brings the filters along.
    await page.getByRole("button", { name: "Back to results for “booking”" }).click();
    await expect(dialog(page).getByRole("button", { name: /^Remove filter/ })).toHaveCount(3);
    await expect(hits(page)).toHaveCount(1);
});

test("combines network, sender, kind of chat and days", async ({ page }) => {
    const getByLabel = (name: string) =>
        dialog(page)
            .getByRole("combobox", { name, exact: true })
            .or(dialog(page).getByLabel(name, { exact: true }));
    await getByLabel("Network").selectOption("WhatsApp, Personal");
    await words(page).fill("a");
    await expect(hits(page).first()).toBeVisible();
    await getByLabel("Name of sender").fill("tala");
    await expect(hits(page).first()).toContainText("Tala Pereira:");
    await expect(hits(page).filter({ hasNotText: "Tala Pereira:" })).toHaveCount(0);
    await getByLabel("Chats").selectOption("Direct chats");
    await expect(hits(page)).toHaveCount(0);
    await getByLabel("Chats").selectOption("Groups");
    await expect(hits(page).first()).toBeVisible();
    // One's own messages have no other sender.
    await getByLabel("Sent by").selectOption("Me");
    await expect(getByLabel("Name of sender")).toHaveValue("");
    await expect(hits(page).first()).toContainText("You:");
    await getByLabel("Until").fill("2020-01-31");
    await expect(hits(page)).toHaveCount(0);

    await filters(page).click();
    const active = dialog(page).getByRole("group", { name: "Active filters" });
    await expect(active.getByRole("button")).toHaveText([
        "WhatsApp, Personal",
        "Groups",
        "Sent by me",
        `Until ${await day(page)}`,
        "Clear all",
    ]);
    await active.getByRole("button", { name: /^Remove filter: Until/ }).click();
    await expect(words(page)).toBeFocused();
    await expect(hits(page).first()).toContainText("You:");
    await active.getByRole("button", { name: "Clear all" }).click();
    await expect(active).toHaveCount(0);
    await expect(words(page)).toHaveValue("a");
});

/** The day as the page writes it, which depends on the browser's language. */
const day = (page: Page) =>
    page.evaluate(() =>
        new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" }).format(
            new Date(2020, 0, 31),
        ),
    );

test("narrows a merged chat to one of its networks", async ({ page }) => {
    await page.keyboard.press("Escape");
    await page.locator('[data-chat="merged-nadia"]').click();
    await page.getByRole("button", { name: "Search this chat" }).click();
    await filters(page).click();
    await expect(dialog(page).getByRole("combobox", { name: "Chats" })).toHaveCount(0);
    const network = dialog(page).getByRole("combobox", { name: "Network" });
    const status = dialog(page).getByRole("status");
    const count = async (name: string) => {
        await network.selectOption(name);
        await expect(status).toContainText(/result/);
        return parseInt((await status.textContent()) ?? "", 10);
    };
    // The network is enough by itself, and leaves out what came through the other one.
    const own = [await count("WhatsApp"), await count("Signal")];
    expect(Math.min(...own)).toBeGreaterThan(0);
    for (const name of ["Photos", "Files"]) await kind(page, name).click();
    const [all, whatsapp, signal] = [await count("Any network"), await count("WhatsApp"), await count("Signal")];
    expect(whatsapp).toBeGreaterThan(0);
    expect(signal).toBeGreaterThan(0);
    expect(whatsapp + signal).toBe(all);
    await network.selectOption("Telegram");
    // Nothing was searched, so there is nothing to say about how far that went, or to read further back in.
    await expect(status).toHaveText("No message fits.");
    await expect(dialog(page).getByRole("button", { name: "Look further back" })).toHaveCount(0);
});

test("works from the keyboard", async ({ page }) => {
    await expect(filters(page)).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(words(page)).toBeFocused();
    await filters(page).focus();
    await page.keyboard.press("Enter");
    await expect(dialog(page).getByRole("group", { name: "Filters" })).toHaveCount(0);
    await page.keyboard.press("Enter");
    await kind(page, "Links").focus();
    await page.keyboard.press("Space");
    await expect(kind(page, "Links")).toHaveAttribute("aria-pressed", "true");
    await expect(filters(page)).toHaveAccessibleName("Filters, 1 active");
});

for (const colorScheme of ["light", "dark"] as const) {
    for (const width of [1280, 390]) {
        test(`the filters are readable, ${colorScheme}, ${width} px wide`, async ({ page }) => {
            await page.emulateMedia({ colorScheme });
            await page.setViewportSize({ width, height: 800 });
            await kind(page, "Files").click();
            await expect(hits(page).first()).toBeVisible();
            expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id)).toEqual([]);
            await filters(page).click();
            await expect(dialog(page).getByRole("button", { name: "Remove filter: Files" })).toBeVisible();
            expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id)).toEqual([]);
            expect(await dialog(page).evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true);
        });
    }
}
