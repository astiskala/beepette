import { expect, test } from "@playwright/test";
import { PROXY_PORT, SYNAPSE } from "../servers.ts";
import { startProxy } from "./proxy.ts";
import { createWorld, eventFrom, forgottenDevice, received, say, until } from "./world.ts";

test("two people on Beeper write to each other, encrypted, with no bridge between them", async ({ page }) => {
    test.setTimeout(120_000);
    const proxy = startProxy(SYNAPSE, PROXY_PORT);
    const world = await createWorld();
    const { owner, friend } = world;
    try {
        await friend.setDisplayName("Noor");
        // Someone's old devices stay on their account, and must not keep a message from the others.
        await forgottenDevice({ user: friend.getSafeUserId(), password: "pw-friend" });
        const { room_id: id } = await friend.createRoom({
            preset: "trusted_private_chat" as never,
            is_direct: true,
            invite: [owner.getSafeUserId()],
            initial_state: [
                { type: "m.room.encryption", state_key: "", content: { algorithm: "m.megolm.v1.aes-sha2" } },
            ],
        });
        await owner.joinRoom(id);
        await say(friend, id, "Before you signed in");

        await page.goto("/");
        await page.getByLabel("Username or email").fill(world.user);
        await page.getByLabel("Password").fill(world.password);
        await page.getByRole("button", { name: "Sign in" }).click();
        await expect(page.getByText("Up to date")).toBeVisible({ timeout: 30_000 });
        await page.getByRole("button", { name: "Verify" }).click();
        await page.getByLabel("Recovery key").fill(world.recoveryKey);
        await page.getByRole("dialog").getByRole("button", { name: "Verify", exact: true }).click();
        await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 30_000 });
        await page.locator(`[data-chat="${id}"]`).click();

        const box = page.getByRole("textbox", { name: "Message Noor on Beeper" });
        const bubble = (text: string) => page.getByRole("log").locator("[data-msg]").filter({ hasText: text });
        const write = async (text: string) => {
            await box.fill(text);
            await box.press("Control+Enter");
        };
        const arrives = (text: string) => until(text, () => received(world, id).find((m) => m.text === text));
        await write("Lunch on Friday?");
        await arrives("Lunch on Friday?");
        await expect(bubble("Lunch on Friday?").getByRole("img", { name: "Sent", exact: true })).toBeVisible();

        const question = await say(friend, id, "Where?");
        await bubble("Where?").click({ button: "right" });
        await page.getByRole("menuitem", { name: "Reply", exact: true }).click();
        await write("The harbour");
        expect((await arrives("The harbour")).replyTo).toBe(question);

        await page
            .locator('input[type="file"]')
            .first()
            .setInputFiles({ name: "map.txt", mimeType: "text/plain", buffer: Buffer.from("north") });
        await expect(page.getByRole("list", { name: "Attached files" })).toContainText("map.txt");
        await box.press("Control+Enter");
        const sent = await until("the file", () => eventFrom(world, id, (e) => e.getContent().msgtype === "m.file"));
        // The file is locked too: only its key's holder can read it.
        expect(sent.getContent()).toHaveProperty("file.key");
        expect(sent.getWireType()).toBe("m.room.encrypted");

        await page.reload();
        await page.locator(`[data-chat="${id}"]`).click();
        await write("See you there");
        await arrives("See you there");
        expect(received(world, id).map((m) => m.text)).not.toContain("UNREADABLE");
    } finally {
        await page.close();
        proxy.close();
        for (const c of [owner, friend, world.bridge]) c.stopClient();
    }
});
