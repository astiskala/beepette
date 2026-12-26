import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { PROXY_PORT, SYNAPSE } from "../servers.ts";
import { startProxy } from "./proxy.ts";
import { createWorld } from "./world.ts";

test("says that the first chats are on their way, and never that there are none", async ({ page }) => {
    const proxy = startProxy(SYNAPSE, PROXY_PORT);
    const world = await createWorld();
    try {
        await page.clock.install();
        await page.setViewportSize({ width: 1280, height: 800 });
        proxy.deaf = true;
        await page.goto("/");
        await page.getByLabel("Username or email").fill(world.user);
        await page.getByLabel("Password").fill(world.password);
        await page.getByRole("button", { name: "Sign in" }).click();

        const waiting = page.getByRole("heading", { name: "Getting your chats" });
        await expect(page.getByRole("main").getByRole("heading", { name: "Getting your chats" })).toBeVisible();
        await expect(page.getByRole("progressbar", { name: "Getting your chats" })).toBeVisible();
        await expect(page.getByText("Inbox is clear")).toHaveCount(0);
        await expect(page.getByText("Pick a chat")).toHaveCount(0);
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
        await page.clock.fastForward(75_000);
        await expect(page.getByText(/^Still working, 1:\d\d so far/)).toBeVisible();

        // A narrow window has only the list.
        await page.setViewportSize({ width: 390, height: 800 });
        await expect(waiting).toHaveCount(1);
        await expect(waiting).toBeVisible();

        proxy.deaf = false;
        await expect(page.locator(`[data-chat="${world.chats.merged}"]`)).toBeVisible({ timeout: 30_000 });
        await expect(waiting).toHaveCount(0);

        // From then on the saved chats show at once.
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
