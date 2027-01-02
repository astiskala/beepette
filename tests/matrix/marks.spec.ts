import { expect, test, type Page } from "@playwright/test";
import { PROXY_PORT, SYNAPSE } from "../servers.ts";
import { startProxy, type Proxy } from "./proxy.ts";
import { createWorld, isBroken, say, type World } from "./world.ts";

test.describe.configure({ mode: "serial" });

let world: World;
let proxy: Proxy;
let page: Page;
let reminders: string;
let messageId: string;
const problems: string[] = [];
const HOUR = 3_600_000;

type Loose = never;
const row = (id: string) => page.locator(`[data-chat="${id}"]`);
const mark = () => page.getByRole("log").getByText(/^Reminder /);
const signedIn = () => expect(page.getByText("Up to date")).toBeVisible({ timeout: 30_000 });

/** Sets a reminder the way Beeper Desktop does, locked, in the room for them. */
const remind = async (at: number): Promise<string> =>
    (
        await world.owner.sendEvent(
            reminders,
            "com.beeper.message_reminder" as Loose,
            {
                "com.beeper.relates_to": {
                    rel_type: "com.beeper.message_reminder",
                    room_id: world.chats.basic,
                    event_id: messageId,
                },
                remind_at_ms: at,
            } as Loose,
        )
    ).event_id;

test.beforeAll(async ({ browser }) => {
    proxy = startProxy(SYNAPSE, PROXY_PORT);
    world = await createWorld();
    reminders = (
        await world.owner.createRoom({
            creation_content: { type: "com.beeper.reminders" },
            initial_state: [
                { type: "m.room.encryption", state_key: "", content: { algorithm: "m.megolm.v1.aes-sha2" } },
            ],
        })
    ).room_id;
    page = await (await browser.newContext()).newPage();
    page.on("pageerror", (e) => !isBroken(e.message) && problems.push(e.message));
    page.on("console", (m) => {
        if (m.type() === "error" && !isBroken(m.text())) problems.push(m.text());
    });
    await page.goto("/");
    await page.getByLabel("Username or email").fill(world.user);
    await page.getByLabel("Password").fill(world.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await signedIn();
    await page.getByRole("button", { name: "Verify" }).click();
    await page.getByLabel("Recovery key").fill(world.recoveryKey);
    await page.getByRole("dialog").getByRole("button", { name: "Verify", exact: true }).click();
    await row(world.chats.basic).click();
    await expect(page.getByRole("textbox", { name: /^Message / })).toBeEnabled({ timeout: 30_000 });
    messageId = await say(world.friend, world.chats.basic, "Shall we meet on Friday?");
    await expect(page.getByRole("log").getByText("Shall we meet on Friday?")).toBeVisible({ timeout: 30_000 });
});
test.afterAll(async () => {
    await page.close();
    proxy.close();
    for (const c of [world.owner, world.friend, world.bridge]) c.stopClient();
});
test.afterEach(() => expect(problems).toEqual([]));

test("shows a locked reminder set in another app, after a reload too, until it is dismissed there", async () => {
    const id = await remind(Date.now() + HOUR);
    await expect(mark()).toBeVisible();
    // Enough of them that the first sync no longer holds the reminder.
    for (let i = 0; i < 25; i++) await world.owner.sendEvent(reminders, "org.example.other" as Loose, { i } as Loose);
    await page.reload();
    await signedIn();
    await row(world.chats.basic).click();
    await expect(mark()).toBeVisible({ timeout: 30_000 });
    await world.owner.redactEvent(reminders, id);
    await expect(mark()).toHaveCount(0);
    await expect(row(world.chats.basic).getByRole("img", { name: /^Reminder / })).toHaveCount(0);
});

test("follows a snooze set and ended in another app", async () => {
    const { basic } = world.chats;
    const snooze = (content: object) =>
        world.owner.setRoomAccountData(basic, "com.beeper.chats.snoozed" as Loose, content as Loose);
    await snooze({ snoozed_until_ms: Date.now() + HOUR });
    await expect(row(basic)).toHaveCount(0);
    await page.getByRole("button", { name: "Snoozed" }).click();
    await expect(row(basic)).toBeVisible();
    await page.getByRole("button", { name: /^Inbox/ }).click();
    await snooze({});
    await expect(row(basic)).toBeVisible();
    await snooze({ snoozed_until_ms: Date.now() + 2500 });
    await expect(row(basic)).toHaveCount(0);
    await expect(row(basic)).toBeVisible();
});

test("follows a label made, changed and deleted in another app", async () => {
    const { basic, merged } = world.chats;
    const { room_id: label } = await world.owner.createRoom({
        name: "Trip",
        creation_content: { type: "m.space", "com.beeper.label": true },
        initial_state: [{ type: "com.beeper.label.color", state_key: "", content: { color_index: 8 } }],
    });
    const button = page.getByRole("navigation").getByRole("button", { name: /^Label Trip/ });
    await expect(button).toBeVisible();
    const child = (id: string, content: object) =>
        world.owner.sendStateEvent(label, "m.space.child" as Loose, content as Loose, id);
    await child(merged, { via: ["localhost"] });
    await button.click();
    await expect(row(merged)).toBeVisible();
    await expect(row(basic)).toHaveCount(0);
    await child(basic, { via: ["localhost"] });
    await expect(row(basic)).toBeVisible();
    await child(merged, {});
    await expect(row(merged)).toHaveCount(0);
    await world.owner.leave(label);
    await expect(button).toHaveCount(0);
    await expect(row(merged)).toBeVisible();
});

test("puts a chat under a label made in another app, and takes it out", async () => {
    const { basic } = world.chats;
    const { room_id: label } = await world.owner.createRoom({
        name: "Work",
        preset: "private_chat" as Loose,
        creation_content: { type: "m.space", "com.beeper.label": true },
    });
    const childNow = () => world.owner.getStateEvent(label, "m.space.child", basic).catch(() => undefined);
    await expect(page.getByRole("navigation").getByRole("button", { name: /^Label Work/ })).toBeVisible();
    await row(basic).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Labels" }).click();
    const work = page.getByRole("dialog", { name: "Labels" }).getByRole("checkbox", { name: "Work" });
    await work.check();
    await expect.poll(childNow).toEqual({ via: ["localhost"] });
    await expect(page.getByRole("dialog", { name: "Labels" }).getByRole("alert")).toHaveCount(0);
    await work.uncheck();
    await expect.poll(childNow).toEqual({});
    await page.keyboard.press("Escape");
    const links = [...proxy.writes].filter(([what]) => what.includes("m.space.child"));
    expect(links.map(([, times]) => times)).toEqual([2]);
});

test("wrote nothing else about any of it", () => {
    const writes = [...proxy.writes.keys()].filter(
        (w) => /state\/|snoozed|createRoom|leave|redact/.test(w) && !w.includes("m.space.child"),
    );
    expect(writes).toEqual([]);
    expect(proxy.sends).toEqual([]);
});
