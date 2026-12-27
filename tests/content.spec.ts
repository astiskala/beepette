import { expect, test, type Page } from "@playwright/test";

const row = (page: Page, id: string) => page.locator(`[data-chat="${id}"]`);
const log = (page: Page) => page.getByRole("log");
const details = (page: Page) => page.getByRole("complementary", { name: "Details" });

test.beforeEach(async ({ page }) => {
    await page.goto("/?demo");
    await expect(row(page, "nadia-wa").or(row(page, "merged-nadia")).first()).toBeVisible();
});

test("keeps requests out of a network's inbox, and leads to them from there", async ({ page }) => {
    await page.getByRole("button", { name: /^LinkedIn/ }).click();
    await expect(row(page, "kavya")).toBeVisible();
    await expect(row(page, "stranger")).toHaveCount(0);
    await row(page, "kavya").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Archive" }).click();
    await page.getByRole("button", { name: "Show 1 request" }).click();
    await expect(row(page, "stranger")).toBeVisible();
    await page.getByRole("button", { name: /^Signal/ }).click();
    await expect(page.getByRole("button", { name: /^Requests \d/ })).toHaveCount(0);
});

test("shows a poll, and takes, moves and takes back a vote", async ({ page }) => {
    await row(page, "board").click();
    const poll = log(page).getByRole("group", { name: "Poll: What do we play on Friday?" });
    const [first, second] = [
        poll.getByRole("button", { name: /lighthouses/ }),
        poll.getByRole("button", { name: /trains/ }),
    ];
    await expect(first).toHaveAccessibleName(/2 votes/);
    await first.click();
    await expect(first).toHaveAccessibleName(/3 votes/);
    await expect(first).toHaveAttribute("aria-pressed", "true");
    await second.click();
    await expect(first).toHaveAccessibleName(/2 votes/);
    await expect(second).toHaveAttribute("aria-pressed", "true");
    await second.click();
    await expect(second).toHaveAttribute("aria-pressed", "false");
});

test("makes a poll where the network has them", async ({ page }) => {
    await row(page, "daniela").click();
    await expect(page.getByRole("button", { name: "Make a poll" })).toHaveCount(0);
    await row(page, "ingrid").click();
    await page.getByRole("button", { name: "Make a poll" }).click();
    const form = page.getByRole("dialog", { name: "Make a poll" });
    await expect(form).toContainText("Ingrid Lindqvist on Signal");
    await form.getByLabel("Question").fill("Which day?");
    await form.getByLabel("Option 1").fill("Friday");
    await form.getByLabel("Option 2").fill("Friday");
    await form.getByRole("button", { name: "Send poll" }).click();
    await expect(form.getByRole("alert")).toHaveText("Two options are the same.");
    await form.getByLabel("Option 2").fill("Saturday");
    await form.getByRole("button", { name: "Add an option" }).click();
    await expect(form.getByRole("textbox", { name: "Option 3" })).toBeFocused();
    await form.getByRole("button", { name: "Send poll" }).click();
    await expect(form).toHaveCount(0);
    const poll = log(page).getByRole("group", { name: "Poll: Which day?" });
    await expect(poll.getByRole("button")).toHaveCount(2);
});

test("shows where a location is, and loads nothing from there", async ({ page }) => {
    await row(page, "chidi").click();
    await expect(log(page).getByText("Harbour Arms")).toBeVisible();
    const link = log(page).getByRole("link", { name: "Open the map" });
    await expect(link).toHaveAttribute("href", /^https:\/\/www\.openstreetmap\.org\/\?mlat=59\.91/);
});

test("offers editing next to a message, and says why where it can't", async ({ page }) => {
    await row(page, "chidi").click();
    await log(page).getByText("I'll be there").hover();
    await page.getByRole("button", { name: /^Edit You: I'll be there/ }).click();
    await expect(page.getByText("Editing", { exact: true })).toBeVisible();
    await row(page, "daniela").click();
    await log(page).getByText("Is the clinic open").click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: /Edit.*Google Messages doesn't allow editing/ })).toBeDisabled();
});

test("a right click on a word opens the message's menu, and on words selected before it doesn't", async ({ page }) => {
    await row(page, "daniela").click();
    const words = log(page).getByText("Is the clinic open");
    for (let i = 0; i < 2; i++) {
        await words.click({ button: "right", position: { x: 40, y: 8 } });
        await expect(page.getByRole("menuitem", { name: "Copy text" })).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(page.getByRole("menu")).toHaveCount(0);
    }
    await words.dblclick({ position: { x: 40, y: 8 } });
    await words.click({ button: "right", position: { x: 40, y: 8 } });
    await expect(page.getByRole("menu")).toHaveCount(0);
});

test("keeps what a change says beside the list, clear of the open chat", async ({ page }) => {
    await row(page, "jonah").click();
    await row(page, "studio").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Archive" }).click();
    const box = await page.getByRole("status").filter({ hasText: "Archived Studio move" }).locator("div").boundingBox();
    const chat = await page.getByRole("main").boundingBox();
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(chat?.x ?? 0);
});

test("centres pins that don't fill a row", async ({ page }) => {
    const pins = page.getByRole("group", { name: "Pinned" });
    while ((await pins.getByRole("button").count()) > 3) {
        await pins.getByRole("button").last().click({ button: "right" });
        await page.getByRole("menuitem", { name: "Unpin" }).click();
        await expect(page.getByRole("menu")).toHaveCount(0);
    }
    const all = await pins.boundingBox();
    const [first, last] = [
        await pins.getByRole("button").first().boundingBox(),
        await pins.getByRole("button").last().boundingBox(),
    ];
    if (!all || !first || !last) throw new Error("Nothing to measure");
    expect(Math.abs(first.x - all.x - (all.x + all.width - last.x - last.width))).toBeLessThan(2);
    expect(first.x - all.x).toBeGreaterThan(20);
});

test("the details name what a network lacks", async ({ page }) => {
    await page.locator("[data-chat]").filter({ hasText: "Daniela Ibarra" }).first().click();
    await page.getByRole("button", { name: "Details" }).click();
    await expect(details(page)).toContainText("Not available here: replies, edits, deleting for everyone and polls.");
});

test("fills the details with the chat, what can be done, and what was shared", async ({ page }) => {
    await row(page, "merged-nadia").click();
    await page.getByRole("button", { name: "Details" }).click();
    await expect(details(page).getByRole("heading", { name: "Nadia Haddad" })).toBeVisible();
    await expect(details(page).getByRole("button", { name: "Open photo cabin.jpg" })).toBeVisible();
    // These networks can do everything, so there is nothing to say about them.
    await expect(details(page)).not.toContainText("Not available here");
    await details(page)
        .getByRole("button", { name: /cabin-booking\.pdf/ })
        .click();
    await expect(page.locator("[data-found]")).toContainText("cabin-booking.pdf");
    await details(page).getByRole("button", { name: "Mute" }).click();
    await expect(details(page).getByRole("button", { name: "Unmute" })).toBeVisible();
});

test("sends where the person is, once they have seen it", async ({ page, context }) => {
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation({ latitude: 59.9112345, longitude: 10.7576543, accuracy: 20 });
    await row(page, "daniela").click();
    await expect(page.getByRole("button", { name: "Send your location" })).toHaveCount(0);
    await row(page, "ingrid").click();
    await page.getByRole("button", { name: "Send your location" }).click();
    const form = page.getByRole("dialog", { name: "Send your location" });
    await expect(form).toContainText("To Ingrid Lindqvist on Signal");
    await expect(form.getByRole("status")).toContainText("59.91123, 10.75765, to within 20 m");
    await expect(log(page).getByText("My location")).toHaveCount(0);
    await form.getByRole("button", { name: "Send location" }).click();
    await expect(form).toHaveCount(0);
    const sent = log(page).locator("[data-msg]").filter({ hasText: "My location" });
    await expect(sent.getByRole("link", { name: "Open the map" })).toHaveAttribute(
        "href",
        /mlat=59\.91123&mlon=10\.75765/,
    );
});

test("says why when the browser won't tell where the person is", async ({ page }) => {
    await page.addInitScript(() => {
        navigator.geolocation.getCurrentPosition = (_, no) => no?.({ code: 1 } as GeolocationPositionError);
    });
    await page.reload();
    await row(page, "ingrid").click();
    await page.getByRole("button", { name: "Send your location" }).click();
    const form = page.getByRole("dialog", { name: "Send your location" });
    await expect(form.getByRole("alert")).toContainText("Your browser didn't share your location.");
    await expect(form.getByRole("button", { name: "Send location" })).toBeDisabled();
    await page.evaluate(() => {
        navigator.geolocation.getCurrentPosition = (yes) =>
            yes({ coords: { latitude: 59.9, longitude: 10.7, accuracy: 20 } } as GeolocationPosition);
    });
    await form.getByRole("button", { name: "Try again" }).click();
    await expect(form.getByRole("status")).toContainText("59.9, 10.7");
    await expect(form.getByRole("alert")).toHaveCount(0);
    await expect(form.getByRole("button", { name: "Send location" })).toBeEnabled();
});

test("puts an emoji where the cursor is", async ({ page }) => {
    await row(page, "ingrid").click();
    const box = page.getByRole("textbox", { name: /^Message / });
    await box.fill("Hello there");
    await box.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(5, 5));
    await page.getByRole("button", { name: "Add an emoji" }).click();
    await page.getByRole("textbox", { name: "Find an emoji" }).fill("rocket");
    await page.getByRole("button", { name: "rocket", exact: true }).click();
    await expect(box).toHaveValue("Hello🚀 there");
    await expect(box).toBeFocused();
    await page.keyboard.type("!");
    await expect(box).toHaveValue("Hello🚀! there");
});
