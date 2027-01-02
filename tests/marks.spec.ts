import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { isNoise } from "./browsers.ts";

const row = (page: Page, id: string) => page.locator(`[data-chat="${id}"]`);
const clean = async (page: Page) => expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

let problems: string[];
test.beforeEach(async ({ page }) => {
    problems = [];
    page.on("console", (m) => m.type() === "error" && !isNoise(m.text()) && problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(e.message));
    await page.goto("/?demo");
    await expect(row(page, "studio")).toBeVisible();
});
test.afterEach(() => expect(problems).toEqual([]));

test("keeps a snoozed chat out of the inbox, and says when it comes back", async ({ page }) => {
    await expect(row(page, "dentist")).toHaveCount(0);
    await page.getByRole("group", { name: "Show" }).getByRole("button", { name: "Snoozed" }).click();
    await expect(row(page, "dentist")).toContainText("Until ");
    await clean(page);
    await row(page, "dentist").click();
    await page.getByRole("button", { name: "Details" }).click();
    await expect(page.getByRole("complementary", { name: "Details" })).toContainText("Snoozed until");
});

test("marks a pinned chat that has a reminder", async ({ page }) => {
    const pinned = page.getByRole("group", { name: "Pinned" });
    await expect(pinned.getByRole("img", { name: /^Reminder / })).toHaveCount(1);
    await clean(page);
});

test("lists the chats of a label", async ({ page }) => {
    const rail = page.getByRole("navigation");
    await rail.getByRole("button", { name: /^Label Cabin weekend/ }).click();
    await expect(page.locator("[data-chat]")).toHaveCount(2);
    await expect(row(page, "merged-nadia")).toBeVisible();
    await expect(row(page, "studio")).toBeVisible();
    await clean(page);
    await row(page, "studio").click();
    await page.getByRole("button", { name: "Details" }).click();
    await expect(page.getByRole("complementary", { name: "Details" })).toContainText("Cabin weekend");
    await rail.getByRole("button", { name: /^Inbox/ }).click();
    await expect(row(page, "daniela")).toBeVisible();
});

test("marks a chat and the message that has a reminder", async ({ page }) => {
    await expect(row(page, "daniela").getByRole("img", { name: /^Reminder / })).toBeVisible();
    await expect(row(page, "studio").getByRole("img", { name: /^Reminder / })).toHaveCount(0);
    await row(page, "daniela").click();
    await expect(page.getByRole("log").getByText(/^Reminder /)).toHaveCount(1);
    await clean(page);
});

test("puts chats under a label and takes them out, merged ones too", async ({ page }) => {
    const label = page.getByRole("navigation").getByRole("button", { name: /^Label Cabin weekend/ });
    const choose = async (id: string, on: boolean) => {
        await row(page, id).click({ button: "right" });
        await page.getByRole("menuitem", { name: "Labels" }).click();
        const dialog = page.getByRole("dialog", { name: "Labels" });
        await expect(dialog.getByRole("checkbox")).toBeChecked({ checked: !on });
        await dialog.getByRole("checkbox", { name: "Cabin weekend" }).setChecked(on);
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
    };
    await choose("family", true);
    await label.click();
    await expect(row(page, "family")).toBeVisible();
    await choose("merged-nadia", false);
    await expect(row(page, "merged-nadia")).toHaveCount(0);
});
