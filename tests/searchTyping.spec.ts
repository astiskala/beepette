import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { command, isNoise } from "./browsers.ts";

const dialog = (page: Page) => page.getByRole("dialog", { name: "Search messages" });
const options = (page: Page) => page.getByRole("listbox", { name: "Results" }).getByRole("option");
const words = (page: Page) => page.getByRole("combobox", { name: "Search messages" });
const filters = (page: Page) => dialog(page).getByRole("button", { name: /^Filters/ });
const active = (page: Page) => dialog(page).getByRole("group", { name: "Active filters" });
const status = (page: Page) => dialog(page).getByRole("status");
/** What was found, once the search is over. */
const results = async (page: Page) => {
    await expect(status(page)).toContainText(/^(?:\d+ result|Showing|No message)/);
    // Without the picture, which starts out as initials.
    return options(page).locator(":scope > :last-child").allTextContents();
};

let problems: string[];
test.beforeEach(async ({ page }) => {
    problems = [];
    page.on("console", (m) => m.type() === "error" && !isNoise(m.text()) && problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(e.message));
    await page.goto("/?demo");
    await expect(page.locator('[data-chat="family"]')).toBeVisible();
    await command(page, "Shift+f");
});
test.afterEach(() => expect(problems).toEqual([]));

test("typed operators find what the filters find, and show there", async ({ page }) => {
    await words(page).fill('has:voice is:group network:"whatsapp"');
    await expect(active(page).getByRole("button")).toHaveText(["WhatsApp", "Groups", "Voice messages", "Clear all"]);
    await expect(status(page)).toContainText(/^\d+ result/);
    const typed = await results(page);

    await words(page).fill("");
    await filters(page).click();
    await dialog(page).getByRole("combobox", { name: "Network" }).selectOption("WhatsApp");
    await dialog(page).getByRole("combobox", { name: "Chats" }).selectOption("Groups");
    await dialog(page).getByRole("button", { name: "Voice messages", exact: true }).click();
    await expect(words(page)).toHaveValue("");
    // Each choice searches again, and the results of the one before stand there until then.
    await expect.poll(() => results(page)).toEqual(typed);
});

for (const { typed, label, value, chip } of [
    { typed: "is:group", label: "Chats", value: "Groups", chip: "Groups" },
    { typed: "is:dm", label: "Chats", value: "Direct chats", chip: "Direct chats" },
    { typed: "network:signal", label: "Network", value: "Signal", chip: "Signal" },
    { typed: 'account:"whatsapp, work"', label: "Network", value: "WhatsApp, Work", chip: "WhatsApp, Work" },
]) {
    test(`${typed} finds messages by itself, typed or chosen`, async ({ page }) => {
        await words(page).fill(typed);
        await expect(active(page).getByRole("button")).toHaveText([chip, "Clear all"]);
        await expect(status(page)).toContainText(/^(?:\d+ results?|Showing the newest 100)\./);
        const found = await results(page);
        expect(found.length).toBeGreaterThan(0);

        await words(page).fill("");
        await expect(options(page).first()).toHaveText(/^from:/);
        await filters(page).click();
        await dialog(page).getByRole("combobox", { name: label, exact: true }).selectOption(value);
        await expect.poll(() => results(page)).toEqual(found);
        await words(page).press("ArrowDown");
        await words(page).press("Enter");
        await expect(page.getByRole("log").locator("[data-found]")).toBeVisible();
    });
}

test("which kind a chat is finds nothing by itself inside that chat", async ({ page }) => {
    await page.keyboard.press("Escape");
    await page.locator('[data-chat="family"]').click();
    await page.getByRole("button", { name: "Search this chat" }).click();
    await words(page).fill("is:group ");
    await expect(active(page)).toHaveCount(0);
    await expect(status(page)).toContainText(/^Covers this whole chat/);
    await expect(options(page)).toHaveCount(0);
});

test("a control that is changed takes its operator out of the text, and leaves the rest", async ({ page }) => {
    await words(page).fill("from:me the has:link");
    await filters(page).click();
    const by = dialog(page).getByRole("combobox", { name: "Sent by" });
    await expect(by).toHaveValue("me");
    await by.selectOption("Others");
    await expect(words(page)).toHaveValue("the has:link");
    await filters(page).click();
    await active(page).getByRole("button", { name: "Remove filter: Links" }).click();
    await expect(words(page)).toHaveValue("the");
    await expect(words(page)).toBeFocused();
    await expect(active(page).getByRole("button")).toHaveText(["Sent by others", "Clear all"]);
});

test("completes operators from the keyboard, up to the message", async ({ page }) => {
    await expect(options(page).first()).toHaveText(/^from:/);
    // The help is there to read. Enter does nothing until something is chosen.
    await page.keyboard.press("Enter");
    await expect(words(page)).toHaveValue("");
    await words(page).pressSequentially("ha");
    await page.keyboard.press("ArrowUp");
    await expect(options(page).filter({ hasText: "has:" })).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect(words(page)).toHaveValue("has:");
    await page.keyboard.type("fi");
    await page.keyboard.press("Enter");
    await expect(words(page)).toHaveValue("has:file ");
    await page.keyboard.type("booking");
    await expect(status(page)).toContainText("1 result");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("log").locator("[data-found]")).toContainText("cabin-booking.pdf");
    // Back to the results, what was typed is still there.
    await page.getByRole("button", { name: /^Back to results for/ }).click();
    await expect(words(page)).toHaveValue("has:file booking");
    await expect(active(page).getByRole("button")).toHaveText(["Files", "Clear all"]);
});

test("a name with a space is put in quotation marks", async ({ page }) => {
    await words(page).fill("from:tala");
    const name = options(page).filter({ hasText: 'from:"Tala Pereira"' });
    await name.click();
    await expect(words(page)).toHaveValue('from:"Tala Pereira" ');
    await expect(words(page)).toBeFocused();
    await expect(options(page).first()).toContainText("Tala Pereira:");
    await expect(options(page).filter({ hasNotText: "Tala Pereira:" })).toHaveCount(0);
});

test("finds an exact phrase, and marks it", async ({ page }) => {
    await words(page).fill("it without do");
    await expect(status(page)).toContainText("1 result");
    await words(page).fill('"it without do"');
    await expect(status(page)).toContainText("No message with those words");
    await words(page).fill('"do it without"');
    await expect(status(page)).toContainText("1 result");
    await expect(options(page).locator("mark")).toHaveText("do it without");
});

test("what it doesn't know is searched for as text", async ({ page }) => {
    for (const query of ["note:this", "has:cake", '"', "after:tomorrow", "::"]) {
        await words(page).fill(query);
        await expect(active(page)).toHaveCount(0);
        await expect(dialog(page)).toBeVisible();
    }
    await expect(status(page)).toContainText("No message with those words");
});

for (const colorScheme of ["light", "dark"] as const) {
    for (const width of [1280, 390]) {
        test(`the suggestions are readable, ${colorScheme}, ${width} px wide`, async ({ page }) => {
            await page.emulateMedia({ colorScheme });
            await page.setViewportSize({ width, height: 800 });
            await expect(options(page)).toHaveCount(8);
            expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id)).toEqual([]);
            await words(page).fill("is:group from:");
            await expect(options(page).first()).toHaveAttribute("aria-selected", "true");
            expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id)).toEqual([]);
            expect(await dialog(page).evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true);
        });
    }
}
