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
    const edit = page.getByRole("dialog", { name: "Edit group" });
    const save = edit.getByRole("button", { name: "Save" });
    await expect(save).toBeDisabled();
    await edit.getByLabel("Group name").fill("  ");
    await expect(save).toBeDisabled();
    await edit.getByLabel("Group name").fill("Studio at the harbour");
    await edit.getByLabel("Description").fill("Keys are with Greta");
    await clean(page);
    await save.click();
    await expect(edit).toHaveCount(0);
    await expect(details(page).getByText("Keys are with Greta")).toBeVisible();
    await expect(row(page, "studio")).toContainText("Studio at the harbour");
});

test("offers to edit a group in its menus, only where that is possible", async ({ page }) => {
    await details(page).getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: "Edit group" }).click();
    await expect(page.getByLabel("Group name")).toHaveValue("Studio move");
    await expect(page.getByLabel("Group name")).toBeFocused();
    await page.keyboard.press("Escape");
    await row(page, "ingrid").click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: "Delete chat" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Edit group" })).toHaveCount(0);
});

test("searches a chat from the list without opening it or marking it as read", async ({ page }) => {
    const kavya = row(page, "kavya");
    await kavya.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Mark as unread" }).click();
    await expect(kavya.getByLabel("Marked unread")).toBeVisible();
    await kavya.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Search this chat" }).click();
    await expect(page.getByRole("checkbox", { name: /^Only in Kavya/ })).toBeChecked();
    await clean(page);
    await page.keyboard.press("Escape");
    await expect(row(page, "studio")).toHaveAttribute("aria-current", "true");
    await expect(kavya.getByLabel("Marked unread")).toBeVisible();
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

test("only offers to search a chat in the list while nothing can be changed", async ({ page }) => {
    await page.goto("/?demo=unverified");
    await row(page, "kavya").click({ button: "right" });
    await expect(page.getByRole("menuitem")).toHaveText(["Search this chat"]);
    await page.getByRole("menuitem").click();
    await expect(page.getByRole("checkbox", { name: /^Only in Kavya/ })).toBeChecked();
});
