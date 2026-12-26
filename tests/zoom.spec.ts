import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const viewer = (page: Page) => page.getByRole("dialog", { name: "Photo cabin.jpg" });
const size = (page: Page) => viewer(page).getByRole("button", { name: /^Zoom \d+%/ });
const picture = async (page: Page) => (await viewer(page).locator("img").boundingBox())!;

test.beforeEach(async ({ page }) => {
    await page.goto("/?demo");
    await page.locator('[data-chat="merged-nadia"]').click();
    const photo = page.getByRole("log").getByRole("button", { name: "Open photo cabin.jpg" });
    // The messages move as it loads, away from under the pointer.
    await expect(photo.locator("img")).toBeVisible();
    await photo.click();
    await expect(viewer(page).locator("img")).toBeVisible();
    await expect(size(page)).toHaveText(/100%$/);
});

test("a click enlarges a photo where it was clicked, a drag moves it, and a click puts it back", async ({ page }) => {
    const before = await picture(page);
    const at = { x: before.x + before.width / 4, y: before.y + before.height / 2 };
    await page.mouse.click(at.x, at.y);
    await expect(size(page)).toHaveText(/250%$/);
    // A nearly finished transition can still move the drag origin by several pixels.
    await expect.poll(async () => (await picture(page)).width / before.width).toBeCloseTo(2.5, 4);
    // What was a quarter of the way across still is under the pointer.
    const zoomed = await picture(page);
    expect((at.x - zoomed.x) / zoomed.width).toBeCloseTo(0.25, 1);

    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x - 60, at.y, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => Math.round((await picture(page)).x - zoomed.x)).toBe(-60);
    await expect(size(page)).toHaveText(/250%$/);

    await page.mouse.click(at.x, at.y);
    await expect(size(page)).toHaveText(/100%$/);
});

test("a double click enlarges it too, and a click beside the photo closes it", async ({ page }) => {
    const { x, y, width, height } = await picture(page);
    await page.mouse.dblclick(x + width / 2, y + height / 2);
    await expect(size(page)).toHaveText(/250%$/);
    await page.mouse.dblclick(x + width / 2, y + height / 2);
    await expect(size(page)).toHaveText(/100%$/);
    // Until it has shrunk all the way, the photo still reaches there.
    await expect.poll(async () => Math.round((await picture(page)).width)).toBe(Math.round(width));
    await page.mouse.click(x - 20, y + height / 2);
    await expect(viewer(page)).toHaveCount(0);
});

test("scrolling zooms, and so do the buttons and keys", async ({ page }) => {
    const { x, y, width, height } = await picture(page);
    await page.mouse.move(x + width / 2, y + height / 2);
    await page.mouse.wheel(0, -200);
    await expect(size(page)).not.toHaveText(/100%$/);
    await page.mouse.wheel(0, 2000);
    await expect(size(page)).toHaveText(/100%$/);

    await viewer(page).getByRole("button", { name: "Zoom in" }).click();
    await expect(size(page)).toHaveText(/150%$/);
    await page.keyboard.press("+");
    await expect(size(page)).toHaveText(/225%$/);
    await page.keyboard.press("-");
    await expect(size(page)).toHaveText(/150%$/);
    await page.keyboard.press("0");
    await expect(size(page)).toHaveText(/100%$/);
    await viewer(page).getByRole("button", { name: "Zoom in" }).click();
    expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id)).toEqual([]);
    await size(page).click();
    await expect(size(page)).toHaveText(/100%$/);
    await page.keyboard.press("Escape");
    await expect(viewer(page)).toHaveCount(0);
});

test("two fingers zoom it", async ({ page }) => {
    const { x, y, width, height } = await picture(page);
    const middle = { x: x + width / 2, y: y + height / 2 };
    await viewer(page)
        .locator("img")
        .evaluate((img, { x, y }) => {
            const send = (type: string, pointerId: number, clientX: number) =>
                img.dispatchEvent(
                    new PointerEvent(type, { pointerId, clientX, clientY: y, pointerType: "touch", bubbles: true }),
                );
            send("pointerdown", 11, x - 50);
            send("pointerdown", 12, x + 50);
            send("pointermove", 11, x - 100);
            send("pointermove", 12, x + 100);
            send("pointerup", 11, x - 100);
            send("pointerup", 12, x + 100);
        }, middle);
    await expect(size(page)).toHaveText(/200%$/);
});
