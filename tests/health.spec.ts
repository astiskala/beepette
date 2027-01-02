import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { isNoise, command } from "./browsers.ts";

const health = (page: Page) => page.getByRole("region", { name: "Troubleshooting" });
/** The line of one area. */
const area = (page: Page, name: string) =>
    health(page)
        .getByRole("listitem")
        .filter({ has: page.getByRole("heading", { name, exact: true }) });
const condition = (page: Page, name: string) => area(page, name).getByRole("img");
/** Opens it from the line under the list of chats. */
const open = async (page: Page, state = "") => {
    await page.goto(`/?demo=${state}`);
    await page.getByRole("button", { name: /demo|Offline|Catching up/i }).click();
    await expect(health(page)).toBeVisible();
};

let problems: string[];
test.beforeEach(({ page }) => {
    problems = [];
    page.on("console", (m) => m.type() === "error" && !isNoise(m.text()) && problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(e.message));
});
test.afterEach(() => expect(problems).toEqual([]));

test("shows how each part is doing, and leads to the outbox", async ({ page }) => {
    await open(page);
    await expect(health(page).getByRole("status")).toHaveText("Something needs your attention");
    for (const name of ["Connection to Beeper", "Encryption", "Storage in this browser", "Search and Activity"]) {
        await expect(condition(page, name)).toHaveAccessibleName("Working");
    }
    await expect(condition(page, "Outbox")).toHaveAccessibleName("Needs attention");
    await expect(area(page, "Outbox")).toContainText("1 message not sent, 1 message may not be sent");
    await area(page, "Search and Activity").getByText("Details").click();
    await expect(area(page, "Search and Activity")).toContainText(/Messages search can find[1-9]/);
    await expect(area(page, "Search and Activity").getByRole("button", { name: "Rebuild index" })).toBeVisible();
    await area(page, "Outbox").getByRole("button", { name: "Open the outbox" }).click();
    await expect(health(page)).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Outbox", exact: true })).toBeVisible();
});

test("tells a device without a network from a Beeper that can't be reached, as it happens", async ({
    page,
    context,
}) => {
    await open(page, "offline");
    const connection = area(page, "Connection to Beeper");
    await expect(health(page).getByRole("status")).toHaveText("Something needs your attention");
    await expect(condition(page, "Connection to Beeper")).toHaveAccessibleName("Disconnected");
    await expect(connection).toContainText("Beeper can't be reached");
    await context.setOffline(true);
    await expect(connection).toContainText("This device is offline");
    await context.setOffline(false);
    await expect(connection).toContainText("Beeper can't be reached");
    await connection.getByText("Details").click();
    await expect(connection).toContainText("Last up to date");
    await expect(condition(page, "Storage in this browser")).toHaveAccessibleName("Unknown");
});

test("tells apart what is under way, not verified and can't be saved", async ({ page }) => {
    await open(page, "connecting");
    await expect(condition(page, "Connection to Beeper")).toHaveAccessibleName("Under way");
    await expect(condition(page, "Encryption")).toHaveAccessibleName("Unknown");
    await open(page, "unverified");
    await expect(condition(page, "Encryption")).toHaveAccessibleName("Needs attention");
    // The demo has no session to verify, so it doesn't offer what couldn't work.
    await expect(area(page, "Encryption").getByRole("button")).toHaveCount(0);
    await open(page, "full");
    await expect(condition(page, "Storage in this browser")).toHaveAccessibleName("Needs attention");
    await expect(condition(page, "Connection to Beeper")).toHaveAccessibleName("Working");
});

test("is found by name and from a chat's warning, and follows the search index back to working", async ({ page }) => {
    await page.goto("/?demo");
    await expect(page.locator("[data-chat]").first()).toBeVisible();
    await command(page, "k");
    await page.getByRole("combobox").fill("troubleshooting");
    await page.keyboard.press("Enter");
    await expect(health(page).locator("summary").first()).toBeFocused();
    await expect(condition(page, "Connection to Beeper")).toBeInViewport();
    await page.keyboard.press("Escape");
    await expect(health(page)).toHaveCount(0);

    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const settings = page.getByRole("dialog", { name: "Settings" });
    // Only for when something is wrong, so it stays out of the way.
    await expect(health(page).getByRole("listitem")).toHaveCount(0);
    await settings.locator("summary", { hasText: "Troubleshooting" }).click();
    const search = area(page, "Search and Activity");
    await search.getByText("Details").click();
    await settings.getByRole("button", { name: "Clear index" }).click();
    await settings.getByRole("button", { name: "Clear the index" }).click();
    await expect(condition(page, "Search and Activity")).toHaveAccessibleName("Limited");
    // What puts it right is open for whoever comes back.
    await settings.getByRole("button", { name: "Close" }).click();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await settings.locator("summary", { hasText: "Troubleshooting" }).click();
    await search.getByRole("button", { name: "Rebuild index" }).click();
    await expect(condition(page, "Search and Activity")).toHaveAccessibleName("Under way");
    await expect(area(page, "Search and Activity")).toContainText(/Reading messages: \d+ of \d+ chats/);
    await expect(condition(page, "Search and Activity")).toHaveAccessibleName("Working", { timeout: 15_000 });

    await page.goto("/?demo=offline");
    await page.locator("[data-chat]").first().click();
    await page.getByRole("main").getByRole("button", { name: "Troubleshooting" }).click();
    await expect(health(page)).toBeVisible();
});

test("the report holds no names, ids or messages", async ({ page }) => {
    await open(page);
    const settings = page.getByRole("dialog", { name: "Settings" });
    await settings.locator("summary", { hasText: "Feedback" }).click();
    const report = await settings.getByRole("textbox", { name: "Report" }).inputValue();
    expect(report).toContain("Not sent");
    expect(report).not.toMatch(/Nadia|Sunday lunch|merged-|@|WhatsApp/);
});

test.describe("on a phone", () => {
    test.use({ hasTouch: true, viewport: { width: 360, height: 640 } });

    test("fits, passes the accessibility rules, and Back closes it", async ({ page }) => {
        for (const colorScheme of ["light", "dark"] as const) {
            await page.emulateMedia({ colorScheme });
            await open(page, "offline");
            for (const summary of await health(page).getByText("Details").all()) await summary.tap();
            expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
        }
        const spill = await health(page).evaluate((el) => el.scrollWidth > el.clientWidth);
        expect(spill).toBe(false);
        const button = await area(page, "Outbox").getByRole("button").boundingBox();
        // 40 pixels. Firefox takes it from two edges between pixels, and is off by less than a ten-thousandth.
        expect(button?.height).toBeGreaterThan(39.999);
        await page.goBack();
        await expect(health(page)).toHaveCount(0);
    });
});
