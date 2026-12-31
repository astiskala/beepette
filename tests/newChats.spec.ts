import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const clean = async (page: Page) => expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
const dialog = (page: Page) => page.getByRole("dialog", { name: "New chat" });
const group = (page: Page) => page.getByRole("dialog", { name: "New group" });
const search = (page: Page) => dialog(page).getByRole("searchbox");
const box = (page: Page, name: string) => page.getByRole("textbox", { name: `Message ${name}` });

test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/?demo");
    await page.getByRole("button", { name: "New chat", exact: true }).click();
    await expect(search(page)).toBeFocused();
});

test("starts a chat with someone from a group once, and then finds that chat", async ({ page }) => {
    await search(page).fill("no such person");
    await expect(dialog(page).getByText("No matching people or chats.")).toBeVisible();
    await search(page).fill("greta");
    const person = dialog(page)
        .getByRole("region", { name: "People" })
        .getByRole("button", { name: /Greta Novak.*WhatsApp, Work.*Studio move/ });
    await expect(person).toBeVisible();
    await clean(page);
    await person.click();
    await expect(box(page, "Greta Novak on WhatsApp, Work")).toBeVisible();

    await page.getByRole("button", { name: "New chat", exact: true }).click();
    await search(page).fill("Greta");
    await expect(person).toHaveCount(0);
    await dialog(page)
        .getByRole("region", { name: "Existing chats" })
        .getByRole("button", { name: "Greta Novak WhatsApp, Work", exact: true })
        .click();
    await expect(box(page, "Greta Novak on WhatsApp, Work")).toBeVisible();
    await expect(page.locator('[data-chat^="direct-"]')).toHaveCount(1);
});

test("looks up a number only on the network the person picks", async ({ page }) => {
    const lookups = dialog(page).getByRole("region", { name: "Look someone up" });
    await search(page).fill("555 0101");
    await expect(lookups).toContainText("Start the number with + and the country code");
    await expect(lookups.getByRole("button")).toHaveText([/on Google Messages$/]);
    await search(page).fill("+1 555-0101");
    await expect(lookups.getByRole("button", { name: /on Signal$/ })).toBeVisible();
    await expect(dialog(page).getByText("Teo Marchetti")).toHaveCount(0);
    await lookups.getByRole("button", { name: /on Signal$/ }).click();
    await clean(page);
    await lookups.getByRole("button", { name: /Teo Marchetti.*Signal/ }).click();
    await expect(box(page, "Teo Marchetti on Signal")).toBeVisible();
});

test("says when a lookup finds nobody, and where only group members can be written to", async ({ page }) => {
    await expect(dialog(page)).toContainText("On Discord");
    await search(page).fill("zzz");
    const lookups = dialog(page).getByRole("region", { name: "Look someone up" });
    await lookups.getByRole("button", { name: /on Telegram$/ }).click();
    await expect(lookups).toContainText("Nobody found on Telegram.");
});

test("creates a group on the chosen account, with someone who was looked up", async ({ page }) => {
    await dialog(page).getByRole("button", { name: "New group" }).click();
    const form = group(page);
    const create = form.getByRole("button", { name: "Create group" });
    await form.getByLabel("Account").selectOption("Signal");
    await expect(form).toContainText("Everyone you add on Signal may be notified.");
    await expect(form).toContainText("Give the group a name.");
    await form.getByLabel("Group name").fill("Harbour trip");
    await expect(form).toContainText("Choose at least 1 person.");
    await expect(create).toBeDisabled();
    await form.getByRole("checkbox").first().check();
    await form.getByRole("searchbox").fill("+15550101");
    await form.getByRole("button", { name: /on Signal$/ }).click();
    await form.getByRole("button", { name: /Teo Marchetti/ }).click();
    await expect(form.getByText(/^Chosen: .*Teo Marchetti/)).toBeVisible();
    await clean(page);
    await create.click();
    await expect(form).toHaveCount(0);
    await expect(box(page, "Harbour trip on Signal")).toBeVisible();
    await expect(page.locator('[data-chat^="group-"]')).toHaveCount(1);
});

test("asks for no name where the network takes none", async ({ page }) => {
    await dialog(page).getByRole("button", { name: "New group" }).click();
    await group(page).getByLabel("Account").selectOption("Messenger");
    await expect(group(page).getByLabel("Group name")).toHaveCount(0);
    await expect(group(page)).toContainText("Choose at least 2 people.");
    await page.keyboard.press("Escape");
    await expect(group(page)).toHaveCount(0);
    await expect(dialog(page)).toHaveCount(0);
});
