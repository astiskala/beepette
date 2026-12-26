import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const row = (page: Page, id: string) => page.locator(`[data-chat="${id}"]`);
const box = (page: Page) => page.getByRole("textbox", { name: /^Message / });
const bubble = (page: Page, text: string | RegExp) =>
    page.getByRole("log").locator("[data-msg]").filter({ hasText: text });
const dialog = (page: Page) => page.getByRole("dialog", { name: "Forward a message" });
const forward = (page: Page) => page.getByRole("menuitem", { name: "Forward" });
const pins = (page: Page) =>
    page
        .getByRole("group", { name: "Pinned" })
        .locator("[data-chat]")
        .evaluateAll((all) => all.map((e) => e.getAttribute("title")));

test.beforeEach(async ({ page }) => {
    await page.goto("/?demo");
    await expect(row(page, "studio")).toBeVisible();
});

test("forwards words to another chat, after what was already written there, and sends nothing itself", async ({
    page,
}) => {
    await row(page, "ingrid").click();
    await box(page).fill("Look at this:");
    await row(page, "studio").click();
    await bubble(page, "Crates. They stack").click({ button: "right" });
    await forward(page).click();
    await expect(dialog(page).getByRole("searchbox")).toBeFocused();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    // Nothing can be sent to a chat whose network is unclear, or to a request that hasn't been accepted.
    await expect(dialog(page).getByRole("button", { name: /Mirela Kowalska|Beeper updates/ })).toHaveCount(0);
    await dialog(page).getByRole("searchbox").fill("ingrid");
    await dialog(page).getByRole("button", { name: "Ingrid Lindqvist Signal" }).click();
    await expect(dialog(page)).toHaveCount(0);
    const words = "Look at this:\nCrates. They stack, and the monitors won't fit in boxes anyway";
    await expect(box(page)).toHaveValue(words);
    await expect(box(page)).toBeFocused();
    await expect(bubble(page, "Crates. They stack")).toHaveCount(0);
    await page.keyboard.press("Control+Enter");
    await expect(bubble(page, "Crates. They stack")).toHaveCount(1);
});

test("forwards a voice message as a voice message", async ({ page }) => {
    await row(page, "family").click();
    await page.getByRole("log").getByText("Soup is fine").waitFor();
    const voice = page
        .getByRole("log")
        .locator("[data-msg]")
        .filter({ has: page.getByRole("button", { name: /^Play/ }) });
    await voice.last().click({ button: "right", position: { x: 4, y: 4 } });
    await forward(page).click();
    await dialog(page).getByRole("button", { name: "Ingrid Lindqvist Signal" }).click();
    await expect(page.getByRole("list", { name: "Attached files" }).getByRole("listitem")).toHaveCount(1);
    await expect(voice).toHaveCount(0);
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(voice).toHaveCount(1);
});

test("doesn't offer to forward a message that disappears", async ({ page }) => {
    const text = "Found the bookshop";
    const chat = page.locator("[data-chat]").filter({ hasText: text });
    await chat.click();
    await bubble(page, text).click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: "Copy text" })).toBeVisible();
    await expect(forward(page)).toHaveCount(0);
});

test("moves a pin from its menu, and by dragging it", async ({ page }) => {
    const [first, second, third, fourth] = await pins(page);
    await row(page, "chidi").click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: "Move pin later" })).toHaveCount(0);
    await page.getByRole("menuitem", { name: "Move pin earlier" }).click();
    await expect.poll(() => pins(page)).toEqual([first, second, fourth, third]);
    await row(page, "chidi").dragTo(page.getByRole("group", { name: "Pinned" }).locator("[data-chat]").first());
    await expect.poll(() => pins(page)).toEqual([fourth, first, second, third]);
});
