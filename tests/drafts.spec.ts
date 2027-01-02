import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { isNoise } from "./browsers.ts";

const row = (page: Page, id: string) => page.locator(`[data-chat="${id}"]`);
const box = (page: Page) => page.getByRole("textbox", { name: /^Message / });
const order = (page: Page) =>
    page.locator("[data-chat]").evaluateAll((all) => all.map((e) => (e as HTMLElement).dataset.chat));
const write = async (page: Page, id: string, text: string) => {
    await row(page, id).click();
    await box(page).fill(text);
};
const attach = (page: Page) =>
    page
        .locator('input[type="file"]')
        .first()
        .setInputFiles({ name: "plan.txt", mimeType: "text/plain", buffer: Buffer.from("Plan") });
const showDrafts = async (page: Page) => {
    await page.getByRole("button", { name: /^Filter chats/ }).click();
    await page.getByRole("menuitemradio", { name: "Drafts", exact: true }).click();
};

let problems: string[];
test.beforeEach(async ({ page }) => {
    problems = [];
    page.on("console", (m) => m.type() === "error" && !isNoise(m.text()) && problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(e.message));
    await page.goto("/?demo");
    await expect(row(page, "studio")).toBeVisible();
});
test.afterEach(() => expect(problems).toEqual([]));

test("lists drafts by when they were changed, with where they go and their files", async ({ page }) => {
    await write(page, "studio", "Half a thought");
    await write(page, "family", "I'll bring soup");
    await row(page, "ingrid").click();
    await attach(page);
    await expect(page.getByText("plan.txt")).toBeVisible();
    // Outside the filter the file shows too.
    await row(page, "kavya").click();
    await expect(row(page, "studio")).toContainText("Draft: Half a thought");
    await showDrafts(page);
    await expect.poll(() => order(page)).toEqual(["ingrid", "family", "studio", "kavya"]);
    await expect(row(page, "studio")).toContainText("To WhatsApp, Work");
    await expect(row(page, "ingrid")).toContainText("plan.txt");
    await expect(row(page, "ingrid")).toContainText("1 file");
    await expect(row(page, "ingrid").getByRole("time")).toBeVisible();
    await expect(page.getByText("3 drafts")).toBeVisible();
    await expect(page.getByText("Attached files are lost when the page is closed or reloaded.")).toBeVisible();
    await row(page, "studio").click();
    await box(page).press("End");
    await box(page).pressSequentially("!");
    await expect.poll(() => order(page)).toEqual(["studio", "ingrid", "family"]);
});

test("discards one draft without opening its chat, and can undo that", async ({ page }) => {
    await write(page, "studio", "Half a thought");
    await write(page, "family", "I'll bring soup");
    await row(page, "kavya").click();
    await showDrafts(page);
    await page.getByRole("button", { name: "Discard the draft to Studio move" }).click();
    await expect(row(page, "studio")).toHaveCount(0);
    await expect(row(page, "family")).toContainText("I'll bring soup");
    await expect(page.getByRole("main").getByRole("heading", { level: 2 })).toHaveText("Kavya Rao");
    await expect(row(page, "kavya")).toBeFocused();
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(row(page, "studio")).toContainText("Half a thought");
    await row(page, "studio").click();
    await expect(box(page)).toHaveValue("Half a thought");
});

test("asks before all drafts of the list are discarded, and leaves those of other lists", async ({ page }) => {
    await write(page, "studio", "Half a thought");
    await write(page, "kavya", "Other network");
    await page
        .getByRole("navigation")
        .getByRole("button", { name: /^WhatsApp/ })
        .click();
    await write(page, "family", "I'll bring soup");
    await showDrafts(page);
    const all = page.getByRole("button", { name: "Discard all" });
    await all.click();
    const dialog = page.getByRole("dialog", { name: "Discard drafts" });
    await expect(dialog).toContainText("Discard all 2 drafts in this list?");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(row(page, "studio")).toContainText("Half a thought");
    await all.click();
    await dialog.getByRole("button", { name: "Discard", exact: true }).click();
    await expect(row(page, "studio")).toHaveCount(0);
    await expect(box(page)).toHaveValue("");
    await page
        .getByRole("navigation")
        .getByRole("button", { name: /^Inbox/ })
        .click();
    await expect(row(page, "kavya")).toContainText("Draft: Other network");
    await expect(page.getByRole("log").getByText("I'll bring soup")).toHaveCount(0);
});

test("keeps the network picked for a merged chat when its draft is discarded", async ({ page }) => {
    await row(page, "merged-nadia").click();
    await page.locator("#route").click();
    const other = page.getByRole("menuitemradio", { checked: false }).first();
    const name = (await other.innerText()).split("\n")[0] ?? "";
    await other.click();
    await box(page).fill("Not yet");
    await row(page, "kavya").click();
    await showDrafts(page);
    await expect(row(page, "merged-nadia")).toContainText(`To ${name}`);
    await page.getByRole("button", { name: /^Discard the draft to/ }).click();
    await page.getByRole("button", { name: /^Filter chats/ }).click();
    await page.getByRole("menuitemradio", { name: "All chats" }).click();
    await row(page, "merged-nadia").click();
    await expect(page.locator("#route")).toContainText(name);
});

for (const colorScheme of ["light", "dark"] as const) {
    test(`the list of drafts is readable, ${colorScheme}`, async ({ page }) => {
        await page.emulateMedia({ colorScheme });
        await write(page, "studio", "Half a thought");
        await attach(page);
        await write(page, "family", "I'll bring soup");
        await showDrafts(page);
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
        await page.setViewportSize({ width: 360, height: 640 });
        await page.getByRole("button", { name: "Back to chats" }).click();
        await expect(row(page, "studio")).toBeInViewport({ ratio: 1 });
    });
}

test("drafts can be selected like other chats, with nothing to discard by mistake", async ({ page }) => {
    await write(page, "studio", "Half a thought");
    await write(page, "family", "I'll bring soup");
    await row(page, "kavya").click();
    await showDrafts(page);
    await page.getByRole("button", { name: "Select chats" }).click();
    await expect(page.getByRole("button", { name: /^Discard/ })).toHaveCount(0);
    await row(page, "studio").click();
    await expect(row(page, "studio")).toBeChecked();
    await expect(row(page, "family")).not.toBeChecked();
    await expect(page.getByRole("main").getByRole("heading", { level: 2 })).toHaveText("Kavya Rao");
    await page.getByRole("button", { name: "Stop selecting" }).click();
    await expect(page.getByRole("button", { name: "Discard all" })).toBeVisible();
    await expect(row(page, "studio")).toContainText("Half a thought");
});

test("a draft follows its chat into a merged chat, and out again", async ({ page }) => {
    await write(page, "kavya", "Half a thought");
    await row(page, "kavya").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Merge with another chat" }).click();
    const dialog = page.getByRole("dialog", { name: "Merge chats" });
    await dialog.getByRole("searchbox", { name: "Find a chat" }).fill("daniela");
    await dialog.getByRole("checkbox", { name: "Daniela Ibarra Google Messages" }).check();
    await dialog.getByLabel("Name").fill("Both of them");
    const place = await box(page).getAttribute("aria-label");
    await dialog.getByRole("button", { name: "Merge", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Both of them" })).toBeVisible();
    await expect(box(page)).toHaveValue("Half a thought");
    await expect(page.getByRole("button", { name: `Send on ${place?.split(" on ")[1]}` })).toBeVisible();
    await page.getByRole("button", { name: "Undo" }).click();
    await row(page, "kavya").click();
    await expect(box(page)).toHaveValue("Half a thought");
    await row(page, "daniela").click();
    await expect(box(page)).toHaveValue("");
});
