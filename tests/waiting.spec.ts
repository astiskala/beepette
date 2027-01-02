import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const row = (page: Page, id: string) => page.locator(`[data-chat="${id}"]`);
const checking = (page: Page) => page.getByRole("main").getByText("Checking for new messages");

test("an upgrade keeps a saved account available offline even when the demo opens first", async ({
    page,
    browserName,
}) => {
    test.skip(browserName !== "chromium", "Playwright can only do this in Chrome");
    // Visit the origin without starting the app, so the previous installation is there when the worker installs.
    await page.goto("/robots.txt");
    await page.evaluate(async () => {
        const previous = await caches.open("beepette-previous");
        await previous.put("/previous.wasm", new Response(""));
    });
    await page.goto("/?demo");
    const files = await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
        const name = (await caches.keys()).find((key) => key !== "beepette-previous");
        if (!name) return [];
        return (await (await caches.open(name)).keys()).map((r) => new URL(r.url).pathname);
    });
    expect(files.some((name) => name.endsWith(".wasm"))).toBe(true);
    expect(files.some((name) => name.includes("search.worker-"))).toBe(true);
});

test("an upgrade notices account files that the previous version kept after it was installed", async ({ page }) => {
    // No worker can be held between installing and taking over, so the built one is stepped through here.
    await page.goto("/robots.txt");
    const steps = await page.evaluate(async () => {
        const listeners = new Map<string, (e: unknown) => void>();
        const listen = (type: string, l: (e: unknown) => void) => listeners.set(type, l);
        const code = await (await fetch("/sw.js")).text();
        // eslint-disable-next-line @typescript-eslint/no-implied-eval -- runs the app's own worker with its events in hand
        const start = new Function("addEventListener", code) as (listens: typeof listen) => void;
        start(listen);
        const send = async (type: string) => {
            let work: Promise<unknown> | undefined;
            listeners.get(type)?.({ waitUntil: (w: Promise<unknown>) => (work = w) });
            await work;
            const names = await caches.keys();
            const name = names.find((n) => n.startsWith("beepette-") && n !== "beepette-previous") ?? "";
            const files = await (await caches.open(name)).keys();
            return { live: files.some((r) => r.url.endsWith(".wasm")), previous: names.includes("beepette-previous") };
        };
        const previous = await caches.open("beepette-previous");
        const installed = await send("install");
        await previous.put("/previous.wasm", new Response(""));
        return [installed, await send("activate")];
    });
    expect(steps).toEqual([
        { live: false, previous: true },
        { live: true, previous: false },
    ]);
});

test("an upgrade keeps the files that didn't change instead of downloading them again", async ({ page }) => {
    await page.goto("/robots.txt");
    const found = await page.evaluate(async () => {
        const listeners = new Map<string, (e: unknown) => void>();
        const listen = (type: string, l: (e: unknown) => void) => listeners.set(type, l);
        const code = await (await fetch("/sw.js")).text();
        // eslint-disable-next-line @typescript-eslint/no-implied-eval -- runs the app's own worker with its events in hand
        const start = new Function("addEventListener", code) as (listens: typeof listen) => void;
        start(listen);
        const names = [...new Set(code.match(/\/assets\/[\w.-]+\.(?:js|wasm|css)/g))];
        const kept = names.filter((name) => !name.includes("/App-"));
        const previous = await caches.open("beepette-previous");
        for (const name of [...kept, "/"]) await previous.put(name, new Response("kept"));
        let work: Promise<unknown> | undefined;
        listeners.get("install")?.({ waitUntil: (w: Promise<unknown>) => (work = w) });
        await work;
        const now = (await caches.keys()).find((n) => n.startsWith("beepette-") && n !== "beepette-previous") ?? "";
        const cache = await caches.open(now);
        const again = [];
        for (const name of [...names, "/"]) {
            if ((await (await cache.match(name))?.text()) !== "kept") again.push(name.replace(/-.*/, ""));
        }
        return { all: names.length > 20, again };
    });
    // The page has no hash in its name, so it always comes from the server.
    expect(found).toEqual({ all: true, again: ["/assets/App", "/"] });
});

for (const [name, width] of [
    ["beside the list", 1280],
    ["on a phone", 390],
] as const) {
    test(`an open chat shows that it may not be up to date, ${name}`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        await page.goto("/?demo=connecting");
        await row(page, "studio").click();
        await expect(checking(page)).toBeVisible();
        // The outline of the page differs on a phone, where the lists are elsewhere.
        expect(
            (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze()).violations,
        ).toEqual([]);
    });
}

test("a chat that is up to date says where it is", async ({ page }) => {
    await page.goto("/?demo");
    await row(page, "studio").click();
    // Longer than it takes for the sign to show.
    await page.waitForTimeout(700);
    await expect(checking(page)).toHaveCount(0);
});

test("an empty list doesn't claim to be complete before it is", async ({ page }) => {
    await page.goto("/?demo=connecting");
    await expect(row(page, "studio")).toBeVisible();
    await page.keyboard.press("5");
    const list = page.getByRole("region", { name: "Chats" });
    await expect(list.getByRole("heading", { name: "Snoozed", exact: true })).toBeVisible();
    await expect(list.getByText("Nothing snoozed")).toHaveCount(0);
});

test("the sign to wait fades instead of turning for those who want less motion", async ({ page }) => {
    const motion = () =>
        page
            .getByRole("main")
            .locator(".animate-spin")
            .first()
            .evaluate((el) => {
                const { animationName, animationDuration } = getComputedStyle(el);
                return `${animationName} ${animationDuration}`;
            });
    await page.goto("/?demo=connecting");
    await row(page, "studio").click();
    await expect(checking(page)).toBeVisible();
    expect(await motion()).toBe("spin 1s");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect.poll(motion).toBe("pulse 2s");
});
