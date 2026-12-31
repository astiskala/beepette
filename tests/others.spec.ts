import { expect, test, type Page } from "@playwright/test";

const row = (page: Page, id: string) => page.locator(`[data-chat="${id}"]`);
const log = (page: Page) => page.getByRole("log");
const bubble = (page: Page, text: string) => log(page).locator("[data-msg]").filter({ hasText: text });

test.beforeEach(async ({ page }) => {
    await page.goto("/?demo");
    await expect(row(page, "family")).toBeVisible();
});

test("shows what a link leads to, and names its site", async ({ page }) => {
    await row(page, "allotment").click();
    const card = log(page).getByRole("link", { name: /Water works in the lane/ });
    await expect(card).toHaveAttribute("href", "https://council.example/water");
    await expect(card).toHaveAttribute("rel", /noreferrer/);
    await expect(card).toContainText("council.example");
    await expect(card.locator("img")).toBeVisible();
});

test("says who reacted and who has seen a message", async ({ page }) => {
    await row(page, "family").click();
    await expect(bubble(page, "it'll be soup").getByRole("button", { name: /^❤️, 2/ })).toHaveAttribute(
        "title",
        "Tala Pereira and Oskar Pereira",
    );
    await expect(bubble(page, "it'll be soup").getByRole("img", { name: /^Seen by/ })).toBeVisible();
    await bubble(page, "it'll be soup").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Who saw it and reacted" }).click();
    const info = page.getByRole("dialog", { name: "About this message" });
    await expect(info.getByRole("list", { name: "Seen by" }).getByRole("listitem")).toHaveText([
        "Tala Pereira",
        "Oskar Pereira",
    ]);
    await expect(info.getByRole("list", { name: "Reactions" })).toContainText("Oskar Pereira");
    await page.keyboard.press("Escape");
    await expect(info).toHaveCount(0);
});

test("shows in the list how far the last message came, unless it shows something else", async ({ page }) => {
    const mark = (id: string) => row(page, id).getByRole("img", { name: /^(Seen|Sent|Delivered)/ });
    // One ends with someone else's message, and one with a reaction to the person's own.
    await expect(row(page, "board")).toContainText("Zofia reacted");
    for (const id of ["daniela", "board"]) await expect(mark(id)).toHaveCount(0);
    await row(page, "daniela").click();
    const box = page.getByRole("textbox", { name: /^Message/ });
    await box.fill("Running late");
    await box.press("Control+Enter");
    await expect(row(page, "daniela")).toContainText("You: Running late");
    await expect(mark("daniela")).toHaveAttribute("aria-label", "Delivered");
    await box.fill("Unfinished");
    await row(page, "allotment").click();
    await expect(row(page, "daniela")).toContainText("Draft: Unfinished");
    await expect(mark("daniela")).toHaveCount(0);
});

test("shows who is typing without moving the messages", async ({ page }) => {
    await row(page, "studio").click();
    await expect(page.getByText("Greta Novak is typing")).toBeVisible();
    await expect(bubble(page, "Crates. They stack")).toBeInViewport();
});

test("says what a chat is for, and when its messages go", async ({ page }) => {
    await row(page, "family").click();
    await page.getByRole("button", { name: "Details" }).click();
    const details = page.getByRole("complementary", { name: "Details" });
    await expect(details).toContainText("Whoever cooks picks the film");
    const timer = details.getByRole("combobox", { name: "New messages disappear" });
    await expect(timer.locator("option:checked")).toHaveText("7 days after they are sent");
    await timer.selectOption("Never");
    await details.getByRole("button", { name: "Save" }).click();
    await expect(details.getByRole("button", { name: "Save" })).toHaveCount(0);
    await expect(timer.locator("option:checked")).toHaveText("Never");
});

test("shows browser details and counts before saving a report", async ({ page }) => {
    await page.getByRole("button", { name: "Settings" }).click();
    const settings = page.getByRole("dialog", { name: "Settings" });
    await settings.locator("summary", { hasText: "Feedback" }).click();
    await expect(settings.getByText(/Review your browser details/)).toBeVisible();
    await expect(settings.getByRole("textbox", { name: "Report" })).toHaveValue(/Browser: .+/);
    await expect(settings.getByRole("textbox", { name: "Report" })).toHaveValue(/Chats: \d+/);
    const saving = page.waitForEvent("download");
    await settings.getByRole("button", { name: "Save report" }).click();
    expect((await saving).suggestedFilename()).toBe("beepette-report.txt");
});

test("goes from a reply to the message it answers", async ({ page }) => {
    await row(page, "family").click();
    await page.locator("[data-chat]").filter({ hasText: "Nadia Haddad" }).first().click();
    await log(page)
        .getByRole("button", { name: /^Go to the message from You/ })
        .first()
        .click();
    await expect(log(page).locator("[data-msg]:focus")).toContainText("handle the keys");
});

test("says who joined a group", async ({ page }) => {
    await row(page, "studio").click();
    await expect(log(page).getByText("Viktor Rao joined")).toBeVisible();
});

test("accepts a message request only when asked, and moves it to the inbox", async ({ page }) => {
    await page.getByRole("button", { name: /^Requests/ }).click();
    await row(page, "stranger").click();
    const bar = page.getByRole("region", { name: "Message request" });
    await expect(bar).toContainText("they may be told");
    await bar.getByRole("button", { name: "Accept" }).click();
    await expect(bar).toHaveCount(0);
    await page
        .getByRole("button", { name: /^Inbox/ })
        .first()
        .click();
    await expect(row(page, "stranger")).toBeVisible();
});

test("shows where a request is from, and opening it doesn't accept it", async ({ page }) => {
    await page.getByRole("button", { name: /^Requests/ }).click();
    await expect(page.getByText(/^Opening a request marks it as read/)).toBeVisible();
    await expect(row(page, "stranger")).toContainText("LinkedIn");
    await expect(row(page, "garden")).toContainText("Group on Signal");
    await row(page, "stranger").focus();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    const bar = page.getByRole("region", { name: "Message request" });
    await expect(bar).toContainText("Group request on Signal");
    // Signal here accepts with a reply only.
    await expect(bar.getByRole("button", { name: "Accept" })).toHaveCount(0);
    await row(page, "stranger").click();
    await expect(bar).toContainText("Message request on LinkedIn");
    await expect(page.locator("[data-chat]")).toHaveCount(3);
});

test("offers nothing for a request whose network supports nothing, and says where to go instead", async ({ page }) => {
    await page.getByRole("button", { name: /^Requests/ }).click();
    await row(page, "prize").click();
    const bar = page.getByRole("region", { name: "Message request" });
    await expect(bar).toContainText("Replying or reacting may accept it");
    await expect(bar).toContainText("To block or report, use Beeper or Instagram.");
    await expect(bar.getByRole("button")).toHaveCount(0);
});

test("deletes a request once confirmed, without calling it a block", async ({ page }) => {
    await page.getByRole("button", { name: /^Requests/ }).click();
    await row(page, "stranger").click();
    const bar = page.getByRole("region", { name: "Message request" });
    const ask = page.getByRole("dialog", { name: "Delete chat" });
    await bar.getByRole("button", { name: "Delete" }).click();
    await expect(ask).toContainText("This doesn't block anyone");
    await ask.getByRole("button", { name: "Cancel" }).click();
    await expect(row(page, "stranger")).toBeVisible();
    await bar.getByRole("button", { name: "Delete" }).click();
    await ask.getByRole("button", { name: "Delete" }).click();
    await expect(row(page, "stranger")).toHaveCount(0);
    await expect(bar).toHaveCount(0);
});

test("a name in a group leads to a chat with only that person", async ({ page }) => {
    await page.locator('[data-chat="studio"]').click();
    const log = page.getByRole("log");
    await log.getByRole("button", { name: "Greta Novak", exact: true }).last().click();
    await page.getByRole("menuitem", { name: /^Start a chat/ }).click();
    await expect(page.getByRole("textbox", { name: "Message Greta Novak on WhatsApp, Work" })).toBeVisible();
    await expect(page.locator('[data-chat^="direct-"]')).toHaveCount(1);

    await page.locator('[data-chat="studio"]').click();
    await page.getByRole("button", { name: "Details" }).click();
    const details = page.getByRole("complementary", { name: "Details" });
    await details.getByRole("button", { name: "Greta Novak" }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "Open your chat" }).click();
    await expect(page.getByRole("textbox", { name: "Message Greta Novak on WhatsApp, Work" })).toBeVisible();
    await expect(page.locator('[data-chat^="direct-"]')).toHaveCount(1);
});

for (const width of [360, 1280]) {
    test(`actions and avatars align with the bubble at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        await row(page, "family").click();
        for (const text of ["it'll be soup", "Who's cooking this week", "Soup is fine"]) {
            const message = bubble(page, text);
            const body = message.locator("[data-bubble]");
            await body.hover();
            const tools = message.locator(".message-tools");
            await expect(tools.getByRole("button").first()).toBeVisible();
            const rect = await body.boundingBox();
            const bar = await tools.boundingBox();
            if (!rect || !bar) throw new Error("Missing bubble or actions");
            expect(Math.abs(rect.y + rect.height / 2 - bar.y - bar.height / 2)).toBeLessThan(1);
        }
        for (const text of ["Who's cooking this week", "Soup is fine"]) {
            const message = bubble(page, text);
            const rect = await message.locator("[data-bubble]").boundingBox();
            const avatar = await message.getByRole("button", { name: /Chat with/ }).boundingBox();
            if (!rect || !avatar) throw new Error("Missing bubble or avatar");
            expect(Math.abs(rect.y + rect.height - avatar.y - avatar.height)).toBeLessThan(1);
        }
    });
}
