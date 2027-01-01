import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { isNoise } from "./browsers.ts";

const open = (page: Page, id: string) => page.locator(`[data-chat="${id}"]`).click();
const log = (page: Page) => page.getByRole("log");
const bubble = (page: Page, text: string) => log(page).locator("[data-msg]").filter({ hasText: text });
const box = (page: Page) => page.getByRole("textbox", { name: /^Message / });
const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
const change = async (page: Page, set: () => Promise<unknown>) => {
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await set();
    await settings(page).getByRole("button", { name: "Close" }).click();
};
/** Starts the page again. Only once it has loaded, or the browser reports the files that the reload cuts off. */
const again = async (page: Page) => {
    await expect(page.getByRole("button", { name: "Settings", exact: true })).toBeVisible();
    await page.reload();
};
const check = (page: Page, name: string, on: boolean) =>
    change(page, () => settings(page).getByRole("checkbox", { name }).setChecked(on));

let problems: string[];
test.beforeEach(async ({ page }) => {
    problems = [];
    page.on("console", (m) => m.type() === "error" && !isNoise(m.text()) && problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(e.message));
    await page.goto("/?demo");
});
test.afterEach(() => expect(problems).toEqual([]));

test("starts with the intended defaults", async ({ page }) => {
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const on = await settings(page)
        .getByRole("checkbox", { checked: true })
        .evaluateAll((all: HTMLInputElement[]) => all.map((x) => x.labels?.[0]?.textContent));
    expect(on).toEqual([
        "Format messages when sent",
        "Show deleted messages",
        "Load photos automatically",
        "Play GIFs automatically",
        "Use single-letter shortcuts",
    ]);
    await expect(settings(page).getByRole("radio", { name: "None" })).toBeChecked();
    await expect(settings(page).getByLabel("Double-click a message to react")).toHaveValue("");
    await expect(settings(page).getByLabel("Notifications")).toHaveValue("off");
});

for (const colorScheme of ["light", "dark"] as const) {
    test(`the settings are readable and fit a phone, ${colorScheme}`, async ({ page }) => {
        await page.emulateMedia({ colorScheme });
        await page.setViewportSize({ width: 340, height: 640 });
        // Request notifications appear only once notifications are on.
        await page.evaluate(() => (Notification.requestPermission = () => Promise.resolve("granted")));
        await page.getByRole("button", { name: "Settings", exact: true }).click();
        await expect(settings(page).getByRole("checkbox", { name: "Include message requests" })).toHaveCount(0);
        await settings(page).getByLabel("Notifications").selectOption("name");
        await expect(settings(page).getByRole("checkbox", { name: "Include message requests" })).toBeVisible();
        const spill = await settings(page).evaluate(
            (el) =>
                [el, ...el.querySelectorAll("*")].filter((x) => x.scrollWidth > x.clientWidth + 1 && x.clientWidth > 1)
                    .length,
        );
        expect(spill).toBe(0);
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    });
}

test("notifications can keep to some networks and messages, also after a reload", async ({ page }) => {
    await page.addInitScript(() => {
        Object.defineProperty(Notification, "permission", { get: () => "granted" });
        Notification.requestPermission = () => Promise.resolve("granted");
    });
    await again(page);
    const open = () => page.getByRole("button", { name: "Settings", exact: true }).click();
    await open();
    await expect(settings(page).getByLabel("Notify about")).toHaveCount(0);
    await settings(page).getByLabel("Notifications").selectOption("text");
    await expect(settings(page).getByRole("alert")).toHaveCount(0);
    await settings(page).getByLabel("Notify about").selectOption("Mentions only");
    await settings(page).getByLabel("Sound").selectOption("Soft chime");
    const networks = settings(page).locator("summary", { hasText: "Networks" });
    await expect(networks).toHaveText("Networks All");
    await networks.focus();
    await page.keyboard.press("Enter");
    await settings(page).getByRole("checkbox", { name: "Discord" }).press("Space");
    await expect(networks).toHaveText("Networks 7 of 8");

    await again(page);
    await open();
    await expect(settings(page).getByLabel("Notify about")).toHaveValue("mentions");
    await expect(settings(page).getByLabel("Sound")).toHaveValue("chime");
    await networks.click();
    await expect(settings(page).getByRole("checkbox", { name: "Discord" })).not.toBeChecked();
    await expect(settings(page).getByRole("checkbox", { name: "Signal" })).toBeChecked();
});

test("says when the browser has withdrawn its permission to notify", async ({ page }) => {
    await page.addInitScript(() => {
        localStorage.setItem("beepette-ui", JSON.stringify({ alerts: "text" }));
        Object.defineProperty(Notification, "permission", { get: () => "denied" });
    });
    await again(page);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(settings(page).getByRole("alert")).toContainText("Your browser blocks notifications");
});

test("Enter starts a new line until the person lets it send, also after a reload", async ({ page }) => {
    await open(page, "studio");
    await box(page).fill("One");
    await box(page).press("Enter");
    await page.keyboard.type("two");
    await expect(box(page)).toHaveValue("One\ntwo");
    await box(page).press("Control+Enter");
    await expect(box(page)).toHaveValue("");
    await expect(bubble(page, "two")).toBeVisible();

    await check(page, "Send with Enter", true);
    await page.reload();
    await open(page, "studio");
    await box(page).fill("Three");
    await box(page).press("Shift+Enter");
    await page.keyboard.type("four");
    await expect(box(page)).toHaveValue("Three\nfour");
    await box(page).press("Enter");
    await expect(box(page)).toHaveValue("");
    await expect(bubble(page, "four")).toBeVisible();
});

test("hides deleted messages if the person wants that", async ({ page }) => {
    await open(page, "allotment");
    await expect(bubble(page, "Message deleted")).toHaveCount(1);
    await check(page, "Show deleted messages", false);
    await expect(bubble(page, "Please close the gate after nine")).toBeVisible();
    await expect(bubble(page, "Message deleted")).toHaveCount(0);
});

test("photos wait for a click if the person wants that", async ({ page }) => {
    await check(page, "Load photos automatically", false);
    await open(page, "merged-nadia");
    const load = log(page).getByRole("button", { name: /^Load photo/ });
    await expect(load).toBeVisible();
    await expect(log(page).getByRole("img", { name: "cabin.jpg" })).toHaveCount(0);
    await load.click();
    // Chrome finishes the demo's drawing only once something happens in the page.
    await expect(async () => {
        await page.mouse.move(640, 300);
        await page.mouse.move(660, 320);
        await expect(log(page).getByRole("img", { name: "cabin.jpg" })).toBeVisible({ timeout: 500 });
    }).toPass();
    await log(page).getByRole("button", { name: "Open photo cabin.jpg" }).click();
    await expect(page.getByRole("dialog", { name: "Photo cabin.jpg" })).toBeVisible();
});

test("photos wait for a click while the browser saves data", async ({ page }) => {
    await page.addInitScript(() => {
        Object.defineProperty(navigator, "connection", { value: { saveData: true }, configurable: true });
    });
    await page.goto("/?demo");
    await open(page, "merged-nadia");
    await expect(log(page).getByRole("button", { name: /^Load photo/ })).toBeVisible();
});

test("GIFs stay still until pressed if the person wants that", async ({ page }) => {
    await open(page, "studio");
    await page.getByLabel("Files to attach").setInputFiles({
        name: "wave.gif",
        mimeType: "image/gif",
        buffer: Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAAAAAAALAAAAAABAAEAAAIBRAA7", "base64"),
    });
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const picture = log(page).getByRole("img", { name: "wave.gif" });
    await expect(picture).toBeVisible();
    await check(page, "Play GIFs automatically", false);
    await expect(picture).toHaveCount(0);
    await log(page)
        .getByRole("button", { name: /^Play GIF/ })
        .click();
    await expect(picture).toBeVisible();
});

test("emoji come in the person's skin tone, where the network takes it", async ({ page }) => {
    await change(page, () => settings(page).getByRole("radio", { name: "Medium", exact: true }).check());
    await open(page, "studio");
    await page.getByRole("button", { name: "Add an emoji" }).click();
    await page.getByLabel("Find an emoji").fill("waving hand");
    await page.getByRole("button", { name: "waving hand" }).click();
    await expect(box(page)).toHaveValue("👋🏽");
    // This network only takes the plain one.
    await open(page, "daniela");
    const bell = bubble(page, "Ring the side bell");
    await bell.hover();
    await bell.getByRole("button", { name: /^React to/ }).click();
    await page.getByRole("button", { name: "React with 👍", exact: true }).click();
    await expect(bell.getByRole("button", { name: /^👍,/ })).toBeVisible();
});

test("a double click reacts only once the person picked a reaction, and takes it back", async ({ page }) => {
    await open(page, "studio");
    await box(page).fill("Double click here");
    await box(page).press("Control+Enter");
    const sent = bubble(page, "Double click here");
    await expect(sent.getByRole("img", { name: "Delivered" })).toBeVisible();
    const reaction = sent.getByRole("button", { name: /^👍,/ });
    await sent.getByText("Double click here").dblclick();
    await expect(sent.getByRole("list", { name: "Reactions" })).toHaveCount(0);
    await change(page, () => settings(page).getByLabel("Double-click a message to react").selectOption("👍"));
    await sent.getByText("Double click here").dblclick();
    await expect(reaction).toHaveAttribute("aria-pressed", "true");
    await sent.getByText("Double click here").dblclick();
    await expect(reaction).toHaveCount(0);
});

test("a list beside the settings leads to every part, and follows along", async ({ page }) => {
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const list = settings(page).getByRole("navigation", { name: "Settings" });
    const parts = settings(page).locator("[data-section]");
    const names = await parts.evaluateAll((all) => all.map((x) => (x as HTMLElement).dataset.section ?? ""));
    await expect(list.getByRole("button")).toHaveText(names);
    const current = list.locator("[aria-current]");
    await expect(current).toHaveText("Notifications");
    // Also the last ones, which can't reach the top, and those that are folded.
    for (const name of names) {
        await list.getByRole("button", { name, exact: true }).click();
        await expect(current).toHaveText(name);
        await expect(settings(page).locator(`[data-section="${name}"]`)).toBeFocused();
        await expect(settings(page).locator(`[data-section="${name}"]`)).toBeInViewport();
    }
    expect(await settings(page).evaluate((el) => el.scrollTop)).toBe(0);
    await expect(settings(page).getByRole("textbox", { name: "Report" })).toBeVisible();
    await list.getByRole("button", { name: "Keyboard" }).press("Enter");
    await page.keyboard.press("Tab");
    await expect(settings(page).getByRole("checkbox", { name: "Use single-letter shortcuts" })).toBeFocused();
    await parts
        .first()
        .locator("..")
        .evaluate((el) => el.scrollTo(0, 0));
    await expect(current).toHaveText("Notifications");
    await page.setViewportSize({ width: 600, height: 700 });
    await expect(list).toBeHidden();
});
