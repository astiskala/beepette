import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { CryptoEvent, type VerificationRequest } from "matrix-js-sdk/lib/crypto-api/index.js";
import { PROXY_PORT, SYNAPSE } from "../servers.ts";
import { startProxy } from "./proxy.ts";
import { backedUp, createWorld, say, until, type World } from "./world.ts";

/** Accepts the browser's request from an already verified session of the same account. */
async function accept(page: Page, world: World) {
    const incoming = new Promise<VerificationRequest>((resolve) =>
        world.owner.once(CryptoEvent.VerificationRequestReceived, resolve),
    );
    await page.getByRole("button", { name: "Verify with another device" }).click();
    const request = await incoming;
    await request.accept();
    const verifier = await until("emoji method started", () => request.verifier);
    const complete = verifier.verify().then(
        () => true,
        () => false,
    );
    const show = await until("emojis from the other session", () => verifier.getShowSasCallbacks() ?? undefined);
    return { show, complete };
}

/** Signs in a fresh browser and opens a chat whose only copy of the old keys is outside this browser. */
async function openLockedChat(page: Page, world: World) {
    const chat = world.chats.basic;
    const oldMessage = "From before this browser signed in";
    await say(world.owner, chat, oldMessage);
    await backedUp(world, 4);
    await page.goto("/");
    await page.getByLabel("Username or email").fill(world.user);
    await page.getByLabel("Password").fill(world.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.locator(`[data-chat="${chat}"]`).click();
    const log = page.getByRole("log");
    const history = log.getByText(oldMessage);
    const composer = page.getByRole("textbox", { name: /^Message / });
    await expect(log.getByText("Can't be read yet", { exact: true }).first()).toBeVisible();
    await expect(history).toHaveCount(0);
    await expect(composer).toHaveCount(0);
    return { history, composer };
}

test("compares emojis before trusting this browser and opens history from the existing backup", async ({ page }) => {
    const proxy = startProxy(SYNAPSE, PROXY_PORT);
    const world = await createWorld();
    try {
        const { history, composer } = await openLockedChat(page, world);

        await page.getByRole("button", { name: "Verify", exact: true }).click();
        const closed = await accept(page, world);
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog")).toHaveCount(0);
        expect(await closed.complete).toBe(false);
        await expect(composer).toHaveCount(0);

        await page.getByRole("button", { name: "Verify", exact: true }).click();
        const rejected = await accept(page, world);
        const emojis = page.getByRole("list", { name: "Verification emojis" });
        await expect(emojis.getByRole("listitem")).toHaveCount(7);
        expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id)).toEqual([]);
        await page.getByRole("button", { name: "They don't match" }).click();
        await expect(page.getByRole("alert")).toContainText("The emojis didn't match");
        expect(await rejected.complete).toBe(false);
        await expect(composer).toHaveCount(0);
        expect(proxy.sends).toEqual([]);

        const cancelled = await accept(page, world);
        await expect(emojis).toBeVisible();
        cancelled.show.cancel();
        await expect(page.getByRole("alert")).toContainText("The verification stopped before it was finished");
        expect(await cancelled.complete).toBe(false);
        await expect(composer).toHaveCount(0);

        const matched = await accept(page, world);
        const symbols = matched.show.sas.emoji?.map(([emoji, name]) => emoji + name);
        if (!symbols) throw new Error("The other session has no emojis");
        await expect(emojis.getByRole("listitem")).toHaveText(symbols);
        await page.getByRole("button", { name: "They match", exact: true }).click();
        await expect(page.getByText("Waiting for the other device to finish.")).toBeVisible();
        await expect(composer).toHaveCount(0);
        await matched.show.confirm();
        expect(await matched.complete).toBe(true);
        await expect(composer).toBeVisible({ timeout: 30_000 });
        await expect(history).toBeVisible({ timeout: 30_000 });
    } finally {
        await page.close();
        proxy.close();
        for (const client of [world.owner, world.friend, world.bridge]) client.stopClient();
    }
});

test("offers the recovery key after emoji verification when the other device does not share the backup key", async ({
    page,
}) => {
    const proxy = startProxy(SYNAPSE, PROXY_PORT);
    const world = await createWorld();
    try {
        await page.route("**/sendToDevice/m.secret.request/*", (route) => route.fulfill({ json: {} }));
        const { history, composer } = await openLockedChat(page, world);
        await page.getByRole("button", { name: "Verify", exact: true }).click();
        const matched = await accept(page, world);
        await page.getByRole("button", { name: "They match", exact: true }).click();
        await matched.show.confirm();
        expect(await matched.complete).toBe(true);

        // Sending doesn't wait for the key to older messages.
        const unlock = page.getByRole("dialog", { name: "Unlock older messages" });
        await expect(unlock).toBeVisible({ timeout: 30_000 });
        await expect(history).toHaveCount(0);
        await unlock.getByRole("button", { name: "Cancel" }).click();
        await expect(composer).toBeVisible();

        // Once the reminder is hidden, the settings still lead there.
        const reminder = page.getByRole("region", { name: "Unlock older messages" });
        await reminder.getByRole("button", { name: "Hide until next time" }).click();
        await page.getByRole("button", { name: "Up to date" }).click();
        await page.getByRole("button", { name: "Unlock older messages" }).click();
        await unlock.getByLabel("Recovery key").fill(world.recoveryKey);
        await unlock.getByRole("button", { name: "Unlock", exact: true }).click();
        await expect(unlock).toHaveCount(0);
        // The settings are still open, and they keep the chat behind them from being read out.
        await page.keyboard.press("Escape");
        await expect(history).toBeVisible({ timeout: 30_000 });
    } finally {
        await page.close();
        proxy.close();
        for (const client of [world.owner, world.friend, world.bridge]) client.stopClient();
    }
});
