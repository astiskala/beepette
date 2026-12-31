import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { isNoise } from "./browsers.ts";
import { DEMO } from "./servers.ts";

const row = (page: Page, id: string) => page.locator(`[data-chat="${id}"]`);
const box = (page: Page) => page.getByRole("textbox", { name: /^Message / });
const bubble = (page: Page, text: string | RegExp) =>
    page.getByRole("log").locator("[data-msg]").filter({ hasText: text });
const people = (page: Page) => page.getByRole("listbox", { name: "People to mention" });

let problems: string[];
test.beforeEach(async ({ page }) => {
    problems = [];
    page.on("console", (m) => m.type() === "error" && !isNoise(m.text()) && problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(e.message));
    await page.goto("/?demo");
    await expect(row(page, "studio")).toBeVisible();
});
test.afterEach(() => expect(problems).toEqual([]));

test("mentions someone from the keyboard", async ({ page }) => {
    await row(page, "studio").click();
    await box(page).pressSequentially("Hi @");
    await expect(people(page).getByRole("option")).toHaveCount(2);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.keyboard.press("ArrowDown");
    await expect(people(page).getByRole("option", { selected: true })).toContainText("Viktor Rao");
    await box(page).pressSequentially("gre");
    await expect(people(page).getByRole("option")).toHaveText([/Greta Novak/]);
    await page.keyboard.press("Enter");
    await expect(box(page)).toHaveValue("Hi @Greta Novak ");
    await expect(people(page)).toHaveCount(0);
    await box(page).pressSequentially("and @nobody");
    await expect(people(page)).toHaveCount(0);
    await page.keyboard.press("Control+Enter");
    const sent = bubble(page, "Hi @Greta Novak and @nobody");
    await expect(sent).toBeVisible();
    await expect(sent.locator("[data-mention]")).toHaveText("@Greta Novak");
});

test("mentions someone with the pointer, and Escape leaves the text alone", async ({ page }) => {
    await row(page, "studio").click();
    await box(page).pressSequentially("@v");
    await people(page).getByRole("option", { name: "Viktor Rao" }).click();
    await expect(box(page)).toHaveValue("@Viktor Rao ");
    await expect(box(page)).toBeFocused();
    await box(page).pressSequentially("@g");
    await page.keyboard.press("Escape");
    await expect(people(page)).toHaveCount(0);
    await box(page).pressSequentially("r");
    await expect(people(page)).toHaveCount(0);
    await page.keyboard.press("Control+Enter");
    await expect(bubble(page, "@Viktor Rao @gr").locator("[data-mention]")).toHaveText(["@Viktor Rao"]);
});

test("offers nobody in a direct chat", async ({ page }) => {
    await row(page, "daniela").click();
    await box(page).pressSequentially("@d");
    await expect(people(page)).toHaveCount(0);
});

test("mutes and unmutes a chat", async ({ page }) => {
    await row(page, "studio").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Mute" }).click();
    await expect(row(page, "studio").getByLabel("Muted")).toBeVisible();
    await row(page, "studio").click();
    await row(page, "studio").press("m");
    await expect(row(page, "studio").getByLabel("Muted")).toHaveCount(0);
});

test("shows an unfinished message in the list", async ({ page }) => {
    await row(page, "studio").click();
    await box(page).fill("Half a thought");
    await expect(row(page, "studio")).not.toContainText("Draft:");
    await row(page, "daniela").click();
    await expect(row(page, "studio")).toContainText("Draft: Half a thought");
});

test("opens without a connection, once it is kept", async ({ page, context, browserName }) => {
    test.skip(browserName !== "chromium", "Playwright can only do this in Chrome");
    await page.evaluate(() => navigator.serviceWorker.ready);
    const files = await page.evaluate(async () => {
        const cache = await caches.open((await caches.keys())[0]!);
        return (await cache.keys()).map((r) => new URL(r.url).pathname);
    });
    expect(files.some((name) => name.endsWith(".wasm") || name.includes("search.worker-"))).toBe(false);
    for (const file of ["/preview.png", "/robots.txt"]) {
        expect(await page.evaluate(async (url) => !!(await caches.match(url)), file)).toBe(false);
    }
    await context.setOffline(true);
    await page.reload();
    await expect(row(page, "studio")).toBeVisible();
    await row(page, "studio").click();
    await expect(box(page)).toBeVisible();
    await context.setOffline(false);
});

test("can be installed", async ({ page }) => {
    const address = await page.locator('link[rel="manifest"]').getAttribute("href");
    const answer = await page.request.get(address ?? "");
    const manifest = (await answer.json()) as { icons: { src: string; type: string }[]; display: string };
    // The window then has the browser's own Back button.
    expect(manifest.display).toBe("minimal-ui");
    for (const { src, type } of manifest.icons) {
        expect((await page.request.get(src)).headers()["content-type"]).toContain(type);
    }
});

test("sends a large photo", async ({ page }) => {
    await row(page, "studio").click();
    const photo = await page.evaluate(async () => {
        const canvas = new OffscreenCanvas(800, 600);
        const pen = canvas.getContext("2d")!;
        const noise = pen.createImageData(800, 600);
        for (let at = 0; at < noise.data.length; at += 65_536) {
            crypto.getRandomValues(noise.data.subarray(at, at + 65_536));
        }
        pen.putImageData(noise, 0, 0);
        const blob = await canvas.convertToBlob({ type: "image/png" });
        const reader = new FileReader();
        reader.readAsDataURL(blob);
        await new Promise((r) => reader.addEventListener("load", r));
        return (reader.result as string).split(",")[1] ?? "";
    });
    await page.getByLabel("Files to attach").setInputFiles({
        name: "noise.png",
        mimeType: "image/png",
        buffer: Buffer.from(photo, "base64"),
    });
    await expect(page.getByRole("list", { name: "Attached files" }).getByRole("listitem")).toHaveCount(1);
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.getByRole("log").getByRole("img", { name: "noise.png" })).toBeVisible();
});

test("can't be put inside another site's page, and says so when a file doesn't exist", async ({ page }) => {
    const answer = await page.request.get("/");
    expect(answer.headers()).toMatchObject({
        "content-security-policy": "frame-ancestors 'none'",
        "cross-origin-opener-policy": "same-origin",
        "x-content-type-options": "nosniff",
    });
    expect((await page.request.get("/no-such-file.txt")).status()).toBe(404);
    expect(await (await page.request.get("/robots.txt")).text()).toMatch(/^User-agent/);
});

test("lets go of the account when the browser keeps the page for the Back button", async ({
    playwright,
    browserName,
}) => {
    test.skip(browserName !== "chromium", "Only Chrome says who holds a lock while a page is kept");
    // Playwright turns this part of the browser off.
    const own = await playwright.chromium.launch({
        ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }),
        ignoreDefaultArgs: ["--disable-back-forward-cache"],
    });
    try {
        const tab = await (await own.newContext({ baseURL: DEMO })).newPage();
        const signIn = tab.getByRole("heading", { name: "Sign in to Beepette" });
        await tab.goto("/");
        await expect(signIn).toBeVisible();
        await tab.goto("/robots.txt");
        await tab.goto("/");
        await expect(signIn).toBeVisible();
        await tab.goto("/robots.txt");
        await tab.goBack();
        await expect(signIn).toBeVisible();
    } finally {
        await own.close();
    }
});
