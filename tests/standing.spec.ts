import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { isNoise } from "./browsers.ts";

const log = (page: Page) => page.getByRole("log");
const bubble = (page: Page, text: string) => log(page).locator("[data-msg]").filter({ hasText: text });
const info = (page: Page) => page.getByRole("dialog", { name: "About this message" });
const list = (page: Page) => page.getByRole("list", { name: "Messages that haven't arrived" });
/** Opens a chat, wherever it is listed. */
const open = async (page: Page, words: string, state = "") => {
    await page.goto(`/?demo=${state}`);
    await page.getByRole("button", { name: /^Outbox/ }).click();
    await list(page).locator("[data-unsent]").filter({ hasText: words }).click();
    await expect(bubble(page, words)).toBeVisible();
};
const why = (page: Page, words: string) => bubble(page, words).getByRole("button", { name: /^Why\?/ });
const about = async (page: Page, words: string) => {
    await bubble(page, words).click({ button: "right" });
    await page.getByRole("menuitem", { name: "About this message" }).click();
};

const UNCERTAIN = "Can I bring it in on Monday?";
const BEHIND = "The back brake squeals too";
const HELD = "The 14th at ten, please";
const FAILED = "Yes, come by any evening";

let problems: string[];
test.beforeEach(({ page }) => {
    problems = [];
    page.on("console", (m) => m.type() === "error" && !isNoise(m.text()) && problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(e.message));
});
test.afterEach(() => expect(problems).toEqual([]));

test("the chat, the outbox and the message window say the same", async ({ page }) => {
    for (const words of [UNCERTAIN, BEHIND, HELD, FAILED]) {
        await open(page, words);
        await why(page, words).click();
        const label = await info(page).getByRole("heading", { level: 3 }).innerText();
        const says = await info(page).getByRole("status").getByRole("paragraph").first().innerText();
        await page.keyboard.press("Escape");
        await expect(info(page)).toHaveCount(0);
        await expect(bubble(page, words)).toContainText(label);
        await expect(list(page).getByRole("listitem").filter({ hasText: words })).toContainText(label);
        await expect(list(page).getByRole("listitem").filter({ hasText: words })).toContainText(says);
    }
});

test("leads from a message that is held up to the one before it, by keyboard, and sends nothing", async ({ page }) => {
    await open(page, BEHIND);
    await why(page, BEHIND).focus();
    await page.keyboard.press("Enter");
    await expect(info(page)).toContainText("WhatsApp, Personal");
    await expect(info(page).getByRole("button", { name: "Try again" })).toHaveCount(0);
    await info(page).getByRole("button", { name: "Go to the earlier message" }).focus();
    await page.keyboard.press("Enter");
    await expect(info(page)).toHaveCount(0);
    await expect(log(page).locator("[data-found]")).toContainText(UNCERTAIN);
    await expect(bubble(page, UNCERTAIN)).toContainText("May not be sent");
    await expect(bubble(page, BEHIND)).toContainText("Behind an earlier message");
});

test("follows the message while it is open", async ({ page }) => {
    await open(page, FAILED);
    await why(page, FAILED).click();
    await expect(info(page).getByRole("status")).toContainText("Beepette closed before it was sent.");
    await info(page).getByRole("button", { name: "Try again" }).click();
    await expect(info(page).getByRole("status")).toContainText("Delivered");
    await expect(info(page).getByRole("button", { name: /Try again|Delete/ })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(bubble(page, FAILED)).toHaveCount(1);
    await expect(why(page, FAILED)).toHaveCount(0);
});

test("deleting from the window closes it and drops only that message", async ({ page }) => {
    await open(page, BEHIND);
    await why(page, BEHIND).click();
    await info(page).getByRole("button", { name: "Delete" }).click();
    await expect(info(page)).toHaveCount(0);
    await expect(bubble(page, BEHIND)).toHaveCount(0);
    await expect(bubble(page, UNCERTAIN)).toContainText("May not be sent");
});

test("without a verified browser nothing can be sent again", async ({ page }) => {
    await open(page, FAILED, "unverified");
    await expect(bubble(page, FAILED).getByRole("button", { name: "Try again" })).toBeDisabled();
    await why(page, FAILED).click();
    await expect(info(page).getByRole("button", { name: "Try again" })).toBeDisabled();
    // The demo has no session to verify, so it doesn't offer what couldn't work.
    await expect(info(page).getByRole("button", { name: "Verify this browser" })).toHaveCount(0);
});

test("explains a message that can't be read, and one that arrived only when asked", async ({ page }) => {
    await page.goto("/?demo");
    await page.locator('[data-chat="ingrid"]').click();
    await about(page, "Can't be read yet");
    await expect(info(page)).toContainText("The key for this message hasn't reached this browser yet.");
    await info(page).getByRole("button", { name: "Connection health" }).click();
    await expect(page.getByRole("dialog", { name: "Connection health" })).toBeVisible();
    await page.keyboard.press("Escape");

    const arrived = "Not yet, I'll chase on Monday";
    await expect(why(page, arrived)).toHaveCount(0);
    await about(page, arrived);
    await expect(info(page).getByRole("status")).toContainText("It reached someone's device.");
    await expect(info(page)).toContainText("Signal");
});

test.describe("on a phone", () => {
    test.use({ hasTouch: true, viewport: { width: 360, height: 640 } });

    test("opens with a tap, fits and passes the accessibility rules", async ({ page }) => {
        for (const colorScheme of ["light", "dark"] as const) {
            await page.emulateMedia({ colorScheme });
            await page.goto("/?demo");
            await page.getByRole("button", { name: /^Showing Inbox/ }).tap();
            await page.getByRole("menuitemradio", { name: /^Outbox/ }).tap();
            await list(page).locator("[data-unsent]").filter({ hasText: BEHIND }).tap();
            await why(page, BEHIND).tap();
            await expect(info(page)).toBeVisible();
            expect((await new AxeBuilder({ page }).include("dialog").analyze()).violations).toEqual([]);
            const spill = await info(page).evaluate((el) => el.scrollWidth > el.clientWidth);
            expect(spill).toBe(false);
        }
    });
});
