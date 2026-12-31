import { expect, test } from "@playwright/test";
import { PROXY_PORT, SYNAPSE } from "../servers.ts";
import { startProxy } from "./proxy.ts";
import { createWorld, say } from "./world.ts";

test("shows that an open chat is catching up, and where the messages that came begin", async ({ page }) => {
    test.setTimeout(120_000);
    const proxy = startProxy(SYNAPSE, PROXY_PORT);
    const world = await createWorld();
    try {
        await page.goto("/");
        await page.getByLabel("Username or email").fill(world.user);
        await page.getByLabel("Password").fill(world.password);
        await page.getByRole("button", { name: "Sign in" }).click();
        const row = page.locator(`[data-chat="${world.chats.basic}"]`);
        await row.waitFor({ timeout: 40_000 });
        await page.getByRole("button", { name: "Verify", exact: true }).first().click();
        await page.getByLabel("Recovery key").fill(world.recoveryKey);
        await page.getByRole("dialog").getByRole("button", { name: "Verify", exact: true }).click();
        await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 30_000 });
        await row.click();
        const chat = page.getByRole("log");
        // The keys to those from before this browser may not have reached it.
        await say(world.friend, world.chats.basic, "Read before");
        await expect(chat.getByText("Read before")).toBeVisible();
        await expect(row.getByLabel(/unread/i)).toHaveCount(0);

        proxy.deaf = true;
        await page.reload();
        await row.click();
        // The saved copy can be older than what was last on screen.
        await expect(chat.locator("[data-msg]").first()).toBeVisible();
        const checking = page.getByRole("main").getByText("Checking for new messages");
        await expect(checking).toBeVisible();

        for (const text of ["First while away", "Second while away"]) {
            await say(world.friend, world.chats.basic, text);
        }
        proxy.deaf = false;
        await expect(chat.getByText("Second while away")).toBeVisible({ timeout: 30_000 });
        await expect(checking).toHaveCount(0);
        const line = page.getByRole("separator", { name: "New messages" });
        await expect(line).toHaveCount(1);
        await expect(chat.locator("[data-msg]", { has: line })).toContainText("First while away");
        // It counts as read, and the line stays for whoever is reading.
        await expect(row.getByLabel(/unread/i)).toHaveCount(0);
        await expect(chat.getByText("Read before")).toBeVisible();
        await expect(line).toBeVisible();
    } finally {
        await page.close();
        proxy.close();
        for (const c of [world.owner, world.friend, world.bridge]) c.stopClient();
    }
});
