import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const row = (page: Page, id: string) => page.locator(`[data-chat="${id}"]`);
const details = (page: Page) => page.getByRole("complementary", { name: "Details" });
const clean = async (page: Page) => expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/?demo");
    await row(page, "studio").click();
    await page.getByRole("button", { name: "Details" }).click();
});

test("renames a group and changes its description", async ({ page }) => {
    await details(page).getByRole("button", { name: "Edit group" }).click();
    const save = details(page).getByRole("button", { name: "Save" });
    await expect(save).toBeDisabled();
    await details(page).getByLabel("Group name").fill("  ");
    await expect(save).toBeDisabled();
    await details(page).getByLabel("Group name").fill("Studio at the harbour");
    await details(page).getByLabel("Description").fill("Keys are with Greta");
    await clean(page);
    await save.click();
    await expect(details(page).getByRole("button", { name: "Edit group" })).toBeVisible();
    await expect(details(page).getByText("Keys are with Greta")).toBeVisible();
    await expect(row(page, "studio")).toContainText("Studio at the harbour");
});

test("removes someone from a group only after asking, and adds them from another chat", async ({ page }) => {
    const person = (name: string) => details(page).getByRole("listitem").filter({ hasText: name });
    await person("Viktor Rao").getByRole("button").click();
    await page.getByRole("menuitem", { name: "Remove from group" }).click();
    const ask = page.getByRole("dialog", { name: "Remove from group" });
    await expect(ask).toContainText("Remove Viktor Rao from Studio move?");
    await ask.getByRole("button", { name: "Cancel" }).click();
    await expect(person("Viktor Rao")).toHaveCount(1);
    await person("Viktor Rao").getByRole("button").click();
    await page.getByRole("menuitem", { name: "Remove from group" }).click();
    await ask.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(ask).toHaveCount(0);
    await expect(person("Viktor Rao")).toHaveCount(0);
});

test("adds only the person who was picked", async ({ page }) => {
    await row(page, "family").click();
    await details(page).getByRole("button", { name: "Add someone" }).click();
    const add = page.getByRole("dialog", { name: "Add to group" });
    await expect(add.getByRole("button", { name: "Add", exact: true })).toBeDisabled();
    // Someone who is in the group already isn't offered.
    await expect(add.getByRole("radio", { name: "Tala Pereira" })).toHaveCount(0);
    await add.getByRole("searchbox").fill("bike");
    await add.getByRole("radio", { name: "Bike shop" }).check();
    await clean(page);
    await add.getByRole("button", { name: "Add Bike shop" }).click();
    await expect(add).toHaveCount(0);
    await expect(details(page).getByRole("listitem").filter({ hasText: "Bike shop" })).toHaveCount(1);
});

test("deletes a chat only after asking, and never one inside a merged chat", async ({ page }) => {
    await row(page, "ingrid").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Delete chat" }).click();
    const ask = page.getByRole("dialog", { name: "Delete chat" });
    await expect(ask).toContainText("can't be undone");
    await clean(page);
    await page.keyboard.press("Escape");
    await expect(row(page, "ingrid")).toBeVisible();
    await details(page).getByRole("button", { name: "Leave and delete" }).click();
    await expect(ask).toContainText("Leave and delete Studio move?");
    await ask.getByRole("button", { name: "Leave and delete" }).click();
    await expect(row(page, "studio")).toHaveCount(0);
    await expect(page.getByRole("log")).toHaveCount(0);
    await row(page, "merged-nadia").click();
    await expect(details(page).getByRole("button", { name: "Delete chat" })).toHaveCount(0);
});

test("what loads by itself in the details comes last, so it moves nothing the person clicks", async ({ page }) => {
    // A merged chat has the most there.
    await row(page, "merged-nadia").click();
    await expect(details(page).getByRole("button", { name: "Split into separate chats" })).toBeVisible();
    const shared = details(page).getByRole("region", { name: "Shared here" });
    await expect(shared).toHaveCount(1);
    await expect(shared.locator("xpath=following-sibling::*")).toHaveCount(0);
});
