import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { PROXY_PORT, SYNAPSE } from "../servers.ts";
import { startProxy } from "./proxy.ts";
import { createWorld } from "./world.ts";

/** How large the saved chat list is. It is encrypted, but still grows with what it holds. */
const savedSize = (page: Page) =>
    page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>((resolve) => {
            const opening = indexedDB.open("beepette");
            opening.onsuccess = () => resolve(opening.result);
        });
        const asked = db.transaction("records").objectStore("records").get("snapshot") as IDBRequest<
            { data: ArrayBuffer } | undefined
        >;
        await new Promise((resolve) => (asked.onsuccess = resolve));
        db.close();
        return asked.result?.data.byteLength ?? 0;
    });

test("says that the first chats are on their way, and never that there are none", async ({ page, browserName }) => {
    const proxy = startProxy(SYNAPSE, PROXY_PORT);
    const world = await createWorld();
    try {
        await page.clock.install();
        await page.setViewportSize({ width: 1280, height: 800 });
        proxy.deaf = true;
        await page.goto("/");
        await expect(page.getByRole("link", { name: "Create or reset a Beeper password" })).toHaveAttribute(
            "href",
            "https://help.beeper.com/quick-references/how-can-i-reset-or-set-a-password",
        );
        const checkCache = async (expected: boolean) => {
            if (browserName !== "chromium") return;
            const cachedCrypto = () =>
                page.evaluate(async () => {
                    await navigator.serviceWorker.ready;
                    const cache = await caches.open((await caches.keys())[0]!);
                    return (await cache.keys()).some((r) => r.url.endsWith(".wasm"));
                });
            await expect.poll(cachedCrypto).toBe(expected);
        };
        await checkCache(false);
        await page.getByLabel("Username or email").fill(world.user);
        await page.getByLabel("Password").fill(world.password);
        const asked = page.waitForRequest(/\/sync\?/, { timeout: 30_000 });
        await page.getByRole("button", { name: "Sign in" }).click();

        const waiting = page.getByRole("heading", { name: "Getting your chats" });
        await expect(page.getByRole("main").getByRole("heading", { name: "Getting your chats" })).toBeVisible();
        await expect(page.getByRole("progressbar", { name: "Getting your chats" })).toBeVisible();
        await expect(page.getByText("Inbox is clear")).toHaveCount(0);
        await expect(page.getByText("Pick a chat")).toHaveCount(0);
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
        // The jump would time out the shorter requests before it, and show the app as offline.
        await asked;
        await checkCache(true);
        await page.clock.fastForward(75_000);
        await expect(page.getByText(/^Still working, 1:\d\d so far/)).toBeVisible();

        // A narrow window has only the list.
        await page.setViewportSize({ width: 390, height: 800 });
        await expect(waiting).toHaveCount(1);
        await expect(waiting).toBeVisible();

        const empty = await savedSize(page);
        proxy.deaf = false;
        await expect(page.locator(`[data-chat="${world.chats.merged}"]`)).toBeVisible({ timeout: 30_000 });
        await expect(waiting).toHaveCount(0);

        // From then on the saved chats show at once. They are saved a few seconds after they arrive, and a browser
        // may not finish a save that only starts as the page goes away.
        await expect.poll(() => savedSize(page), { timeout: 15_000 }).toBeGreaterThan(empty + 500);
        proxy.deaf = true;
        await page.reload();
        await expect(page.locator(`[data-chat="${world.chats.merged}"]`)).toBeVisible();
        await expect(waiting).toHaveCount(0);
    } finally {
        await page.close();
        proxy.close();
        for (const c of [world.owner, world.friend, world.bridge]) c.stopClient();
    }
});
