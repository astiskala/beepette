import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const log = (page: Page) => page.getByRole("log");
const sticker = (page: Page) => log(page).getByRole("img", { name: /^Sticker/ });

// The service worker would answer from its cache what the last test here holds back.
test.use({ serviceWorkers: "block" });

test.beforeEach(async ({ page }) => {
    await page.goto("/?demo");
    await page.locator('[data-chat="studio"]').click();
});

test("shows a contact card with ways to reach the person, and still saves it", async ({ page }) => {
    const card = log(page).getByRole("list", { name: "Contact card" });
    await expect(card).toContainText("Harbour Vans");
    await expect(card.getByRole("link", { name: "+1 555 0100" })).toHaveAttribute("href", "tel:%2B15550100");
    await expect(card.getByRole("link", { name: "book@vans.example" })).toHaveAttribute(
        "href",
        "mailto:book%40vans.example",
    );
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    const [file] = await Promise.all([
        page.waitForEvent("download"),
        log(page).getByRole("button", { name: "Save contact" }).click(),
    ]);
    // WebKit on Linux saves a space as an underscore.
    expect(file.suggestedFilename()).toMatch(/^Harbour[ _]Vans\.vcf$/);
});

test("shows a sticker smaller than a photo, and forwards it as a sticker", async ({ page }) => {
    await expect(sticker(page)).toHaveCount(1);
    expect((await sticker(page).boundingBox())?.width).toBeLessThanOrEqual(160);
    await sticker(page).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Forward" }).click();
    const dialog = page.getByRole("dialog", { name: "Forward a message" });
    await dialog.getByRole("searchbox").fill("ingrid");
    await dialog.getByRole("button", { name: "Ingrid Lindqvist Signal" }).click();
    await expect(page.getByRole("list", { name: "Attached files" })).toContainText("hills");
    await expect(page.getByRole("list", { name: "Attached files" })).not.toContainText("sent as");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(sticker(page)).toHaveCount(1);
});

test("a file's button says what it shows", async ({ page }) => {
    await page.route("**/assets/contacts-*", (route) => route.abort());
    await page.reload();
    await page.locator('[data-chat="studio"]').click();
    await expect(log(page).getByRole("button", { name: "Save Harbour Vans.vcf" })).toBeVisible();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("the page itself never scrolls, whatever a chat holds", async ({ page }) => {
    for (const id of ["studio", "merged-nadia"]) {
        await page.locator(`[data-chat="${id}"]`).click();
        await expect(log(page)).toBeVisible();
        await log(page).evaluate((el) => (el.scrollTop = 0));
        const moved = await page.evaluate(() => {
            const el = document.documentElement;
            el.scrollTop = 500;
            document.body.scrollTop = 500;
            return [el.scrollTop, document.body.scrollTop, el.scrollHeight - el.clientHeight];
        });
        expect(moved).toEqual([0, 0, 0]);
    }
});
