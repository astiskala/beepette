import { expect, test, type Page, type Request } from "@playwright/test";
import { command } from "../browsers.ts";
import { PROXY_PORT, SYNAPSE } from "../servers.ts";
import { startProxy, type Proxy } from "./proxy.ts";
import { backedUp, createWorld, received, say, until, type World, uploadPicture, sendFile, isBroken } from "./world.ts";

test.describe.configure({ mode: "serial" });

let world: World;
let proxy: Proxy;
let page: Page;
const problems: string[] = [];
const PASSPHRASE = "four invented plain words";

const row = (id: string) => page.locator(`[data-chat="${id}"]`);
const log = () => page.getByRole("log");
const dialog = () => page.getByRole("dialog", { name: "Search messages" });
const hits = () => page.getByRole("listbox", { name: "Results" }).getByRole("option");
const live = () => expect(page.getByText("Up to date")).toBeVisible({ timeout: 30_000 });
const search = async (words: string) => {
    if (!(await dialog().isVisible())) {
        await command(page, "Shift+f");
        // From an open chat, the keys search only that one.
        const here = dialog().getByRole("checkbox", { name: /^Only/ });
        if (await here.isVisible()) await here.uncheck();
    }
    await page.getByRole("combobox", { name: "Search messages" }).fill(words);
};
/** Asks again until the index has caught up. */
const finds = (words: string, count: number) =>
    expect(async () => {
        await search("");
        await search(words);
        await expect(hits()).toHaveCount(count, { timeout: 500 });
        await expect(dialog()).toContainText(count ? words : "No message with those words", { timeout: 500 });
    }).toPass({ timeout: 20_000 });
const closeSearch = () => page.keyboard.press("Escape");
/** The names and kinds of everything saved, as someone reading the browser's profile would find it. */
const onDisk = () =>
    page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>((resolve) => {
            const r = indexedDB.open("beepette");
            r.onsuccess = () => resolve(r.result);
        });
        const store = db.transaction("records").objectStore("records");
        const get = <T>(r: IDBRequest<T>) => new Promise<T>((resolve) => (r.onsuccess = () => resolve(r.result)));
        const key = (await get(store.get("key"))) as Record<string, unknown>;
        const names = (await get(store.getAllKeys())).map(String);
        db.close();
        return { names, keyFields: Object.keys(key).sort() };
    });

let secret: string;
test.beforeAll(async ({ browser }) => {
    proxy = startProxy(SYNAPSE, PROXY_PORT);
    world = await createWorld();
    const { whatsapp, signal } = world.chats;
    await say(world.friend, whatsapp, "The lighthouse at dawn");
    for (let i = 0; i < 70; i++) await say(world.friend, whatsapp, `Filler ${i}`);
    secret = await say(world.friend, signal, "A walrus joke");
    await say(world.friend, signal, "The otter is back");
    // One for each encrypted chat.
    await backedUp(world, 3);
    page = await (await browser.newContext()).newPage();
    page.on("pageerror", (e) => !isBroken(e.message) && problems.push(e.message));
    page.on("console", (m) => {
        if (m.type() === "error" && !isBroken(m.text())) problems.push(m.text());
    });
    await page.goto("/");
    await page.getByLabel("Username or email").fill(world.user);
    await page.getByLabel("Password").fill(world.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await live();
    await page.getByRole("button", { name: "Verify" }).click();
    await page.getByLabel("Recovery key").fill(world.recoveryKey);
    await page.getByRole("dialog").getByRole("button", { name: "Verify", exact: true }).click();
    await expect(page.getByRole("region", { name: "Verify this browser" })).toHaveCount(0, { timeout: 30_000 });
});
test.afterAll(async () => {
    await page.close();
    proxy.close();
    for (const c of [world.owner, world.friend, world.bridge]) c.stopClient();
});
test.afterEach(() => expect(problems).toEqual([]));

test("finds encrypted messages that were never opened", async () => {
    await finds("walrus", 1);
    await expect(hits().first()).toContainText("Dana");
    await finds("lighthouse", 0);
});

test("finds the messages of a network without any words", async () => {
    await expect(async () => {
        await search("");
        await search("network:signal");
        await expect(hits().filter({ hasText: "The otter is back" })).toHaveCount(1, { timeout: 500 });
    }).toPass({ timeout: 20_000 });
    await expect(hits().filter({ hasText: "Filler" })).toHaveCount(0);
});

test("collects mentions and replies without marking anything as read, and follows deletions", async () => {
    await closeSearch();
    const { signal, whatsapp } = world.chats;
    const user = world.owner.getSafeUserId();
    const writes: string[] = [];
    const note = (r: Request) => {
        if (/receipt|read_markers|inbox_state|marked_unread/.test(r.url()) && r.method() !== "GET") {
            writes.push(r.url());
        }
    };
    const activity = page.getByRole("navigation").getByRole("button", { name: /^Activity/ });
    const items = page.getByRole("list", { name: "Activity" }).getByRole("listitem");
    await activity.click();
    await expect(page.getByText("No activity")).toBeVisible();
    page.on("request", note);
    const question = await say(world.owner, signal, "Who feeds the geese?");
    const from = (more: object) => ({ msgtype: "m.text", ...more }) as never;
    const { event_id: reply } = await world.friend.sendMessage(
        signal,
        from({
            body: "I do",
            "m.mentions": { user_ids: [user] },
            "m.relates_to": { "m.in_reply_to": { event_id: question } },
        }),
    );
    await world.friend.sendMessage(whatsapp, from({ body: "Look at this", "m.mentions": { user_ids: [user] } }));
    await say(world.friend, whatsapp, "@Owner is only a name here");
    await expect(items).toHaveCount(2, { timeout: 20_000 });
    await expect(items.filter({ hasText: "I do" })).toContainText("Replied to you");
    await expect(items.filter({ hasText: "I do" })).toContainText("Signal");
    await expect(items.filter({ hasText: "Look at this" })).toContainText("Mentioned you");
    await expect(items.filter({ hasText: "Look at this" })).toContainText("WhatsApp");
    await expect(page.getByText(/^Covers \d+ messages this browser has read/)).toBeVisible();
    await world.friend.redactEvent(signal, reply);
    await expect(items).toHaveCount(1, { timeout: 20_000 });
    page.off("request", note);
    expect(writes).toEqual([]);
    await page
        .getByRole("navigation")
        .getByRole("button", { name: /^Inbox/ })
        .click();
});

test("calls nothing new that was read, even when newer messages can't be read", async () => {
    const { whatsapp } = world.chats;
    const { friend, owner } = world;
    const activity = page.getByRole("navigation").getByRole("button", { name: /^Activity/ });
    const inbox = page.getByRole("navigation").getByRole("button", { name: /^Inbox/ });
    const mention = page.getByRole("list", { name: "Activity" }).getByRole("listitem").filter({ hasText: "See here" });
    const dot = mention.getByRole("img", { name: "New" });
    await activity.click();
    const content = { msgtype: "m.text", body: "See here", "m.mentions": { user_ids: [owner.getSafeUserId()] } };
    await friend.sendMessage(whatsapp, content as never);
    const last = await say(friend, whatsapp, "That was all");
    await expect(dot).toBeVisible({ timeout: 20_000 });
    await expect(activity).toHaveAccessibleName(/new$/);
    // Read on another device while Activity is open.
    await owner.sendReadReceipt(await until("the last message", () => owner.getRoom(whatsapp)?.findEventById(last)));
    await expect(dot).toHaveCount(0, { timeout: 20_000 });
    await expect(activity).toHaveAccessibleName("Activity");
    // Nobody has the key of these, so the index never holds them.
    const locked = { algorithm: "m.megolm.v1.aes-sha2", ciphertext: "AwgA", session_id: "gone", sender_key: "gone" };
    const ids: string[] = [];
    for (let i = 0; i < 2; i++) {
        const path = `/rooms/${encodeURIComponent(whatsapp)}/send/m.room.encrypted/locked${i}`;
        const sent = await friend.http.authedRequest<{ event_id: string }>("PUT" as never, path, undefined, {
            ...locked,
            device_id: friend.getDeviceId(),
        });
        ids.push(sent.event_id);
    }
    await inbox.click();
    await expect(row(world.chats.merged).getByLabel(/^[2-9] unread$/)).toBeVisible({ timeout: 20_000 });
    await activity.click();
    await expect(mention).toBeVisible();
    // A wrong mark would come with the next look at the index.
    await page.waitForTimeout(1000);
    await expect(dot).toHaveCount(0);
    await expect(activity).toHaveAccessibleName("Activity");
    for (const id of ids) await friend.redactEvent(whatsapp, id);
    await inbox.click();
});

test("looks further back when asked, and goes to what it finds", async () => {
    await closeSearch();
    await row(world.chats.merged).click();
    await page.getByRole("button", { name: "Search this chat" }).click();
    await expect(dialog()).toContainText("Covers this chat back to today");
    await dialog().getByRole("button", { name: "Look further back" }).click();
    await expect(dialog()).toContainText("Covers this whole chat", { timeout: 20_000 });
    await expect(dialog().getByRole("button", { name: "Look further back" })).toHaveCount(0);
    await finds("lighthouse", 1);
    await hits().first().click();
    await expect(log().locator("[data-found]")).toContainText("The lighthouse at dawn");
    await expect(log().locator("[data-found]")).toBeInViewport();
});

test("goes to a day, says what stops it, and can be stopped", async () => {
    await closeSearch();
    // A page that starts afresh has only the newest messages.
    await page.reload();
    await live();
    await row(world.chats.merged).click();
    await expect(log().getByText("The otter is back")).toBeVisible();
    const first = log().getByText("Hello there");
    await expect(first).toHaveCount(0);
    const go = async () => {
        await page.getByRole("button", { name: "More for this chat" }).click();
        await page.getByRole("menuitem", { name: "Go to a date" }).click();
        await page.getByRole("button", { name: "Go", exact: true }).click();
    };
    const busy = log().getByRole("status").filter({ hasText: "Going back to" });

    proxy.history = "wait";
    await go();
    await expect(busy).toBeVisible();
    await log().getByRole("button", { name: "Stop" }).click();
    await expect(busy).toHaveCount(0);
    await expect(log()).toBeFocused();
    proxy.history = undefined;
    await expect(log().getByText("The otter is back")).toBeInViewport();
    await expect(log().locator("[data-found]")).toHaveCount(0);

    proxy.history = "refuse";
    await go();
    await expect(page.getByText(/^Couldn't load the messages back to/)).toBeVisible();
    await expect(log().getByText("The otter is back")).toBeInViewport();
    proxy.history = undefined;
    await page.getByRole("button", { name: "Try again", exact: true }).click();

    // Everything here was said today, so today starts with the first message of either chat.
    await expect(log().locator("[data-found]")).toContainText("Hello there");
    await expect(log().locator("[data-found]")).toBeInViewport();
    await expect(log().getByText(/^Filler \d+$/)).toHaveText(Array.from({ length: 70 }, (_, i) => `Filler ${i}`));
});

test("finds a photo without words by its kind and network, until it is deleted", async () => {
    await closeSearch();
    const { signal } = world.chats;
    const image = { msgtype: "m.image", body: "sea.png", filename: "sea.png" };
    const id = await sendFile(world.friend, signal, Buffer.from("not really a picture"), {
        ...image,
        info: { mimetype: "image/png", w: 2, h: 2, size: 20 },
    });
    await command(page, "Shift+f");
    await dialog().getByRole("button", { name: "Filters" }).click();
    await dialog().getByRole("button", { name: "Photos" }).click();
    const network = dialog().getByRole("combobox", { name: "Network" });
    /** Asks again until the index has caught up. */
    const on = (name: string, count: number) =>
        expect(async () => {
            await network.selectOption("Any network");
            await network.selectOption(name);
            await expect(dialog()).toContainText(count ? `${count} result` : "No message fits", { timeout: 500 });
        }).toPass({ timeout: 20_000 });
    await on("Signal", 1);
    await expect(hits()).toContainText("Photo");
    await on("WhatsApp", 0);
    await world.friend.redactEvent(signal, id);
    await on("Signal", 0);
});

test("shows people's pictures, and keeps them for the next start", async () => {
    await closeSearch();
    const face = row(world.chats.basic).locator("img[src^='blob:']");
    // Its width is known before all of it is read, and Firefox calls a picture that a reload cuts off corrupt.
    const size = () =>
        face.evaluate(async (i: HTMLImageElement) => {
            await i.decode();
            return i.naturalWidth;
        });
    await expect(face).toHaveCount(0);
    await world.friend.setAvatarUrl(await uploadPicture(world.friend));
    await expect(face).toBeVisible();
    expect(await size()).toBe(128);
    const downloads: string[] = [];
    const note = (r: Request) => {
        if (r.url().includes("/media/download/")) downloads.push(r.url());
    };
    page.on("request", note);
    await page.reload();
    await expect(face).toBeVisible();
    expect(await size()).toBe(128);
    page.off("request", note);
    expect(downloads).toEqual([]);
});

test("keeps the index after a reload, and drops a deleted message", async () => {
    await page.reload();
    await live();
    await finds("lighthouse", 1);
    await world.friend.redactEvent(world.chats.signal, secret);
    await finds("walrus", 0);
    await closeSearch();
});

test("follows what happens to the messages it shows, without being asked again", async () => {
    const { signal } = world.chats;
    const send = async (more: object) =>
        (await world.friend.sendMessage(signal, { msgtype: "m.text", ...more } as never)).event_id;
    const edit = (id: string, body: string) =>
        send({
            body: `* ${body}`,
            "m.new_content": { msgtype: "m.text", body },
            "m.relates_to": { rel_type: "m.replace", event_id: id },
        });
    const changed = await say(world.friend, signal, "The kingfisher sat still");
    const deleted = await say(world.friend, signal, "One kingfisher feather");
    await send({
        body: "A kingfisher for a moment",
        "com.beeper.disappearing_timer": { type: "after_send", timer: 10_000 },
    });
    await finds("kingfisher", 3);
    const soon = { timeout: 15_000 };
    await page.keyboard.press("ArrowDown");
    const chosen = hits().filter({ hasText: "One kingfisher feather" });
    await expect(chosen).toHaveAttribute("aria-selected", "true");
    // From here on nothing in the dialog is touched.
    await expect(hits().filter({ hasText: "for a moment" })).toHaveCount(0, soon);
    await expect(hits()).toHaveCount(2);
    await expect(chosen).toHaveAttribute("aria-selected", "true");
    await edit(changed, "The heron sat still");
    await expect(hits()).toHaveText([/One kingfisher feather/], soon);
    await edit(changed, "The kingfisher is back");
    await expect(hits().filter({ hasText: "The kingfisher is back" })).toHaveCount(1, soon);
    await world.friend.redactEvent(signal, deleted);
    await expect(hits()).toHaveText([/The kingfisher is back/], soon);
    await expect(dialog().getByRole("status")).toContainText("1 result");
    await closeSearch();
});

const care = () => page.getByRole("group", { name: "Search index", exact: true });
/** The line about search, which says what state the index is in. */
const line = () =>
    page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Search and Activity" }) });
const openCare = async () => {
    await page.getByRole("button", { name: "Settings" }).click();
    await page.locator("summary", { hasText: "Troubleshooting" }).click();
    await expect(line().getByRole("img", { name: /Working|Limited|Under way/ })).toBeVisible();
    if (!(await care().isVisible())) await line().getByText("Details").click();
    await expect(care()).toContainText("Space usedAbout");
};
const closeSettings = () =>
    page.getByRole("dialog", { name: "Settings" }).getByRole("button", { name: "Close" }).click();

test("rebuilds the index as far back as before, also after an interruption", async () => {
    await openCare();
    proxy.history = "lose";
    await care().getByRole("button", { name: "Rebuild index" }).click();
    await expect(care().getByRole("alert")).toContainText("Couldn't get all messages");
    await expect(line()).toContainText("A rebuild was interrupted");
    proxy.history = undefined;
    await page.reload();
    await live();
    await finds("lighthouse", 1);
    await finds("walrus", 0);
    await closeSearch();

    await openCare();
    proxy.history = "wait";
    await care().getByRole("button", { name: "Rebuild index" }).click();
    await expect(line()).toContainText(/Reading messages: \d of \d chats/);
    proxy.history = undefined;
    await expect(care().getByRole("button", { name: "Rebuild index" })).toBeVisible({ timeout: 20_000 });
    await closeSettings();
    await finds("lighthouse", 1);
    await finds("otter", 1);
    await closeSearch();
});

test("clears the index and nothing else, until it is rebuilt", async () => {
    await row(world.chats.merged).click();
    const box = page.getByRole("textbox", { name: /^Message / });
    await box.fill("An unfinished thought");
    // Drafts are saved a moment later. This one has to be there before the index goes.
    await page.waitForTimeout(600);
    await openCare();
    const before = (await onDisk()).names.filter((n) => !n.startsWith("index"));
    await care().getByRole("button", { name: "Clear index" }).click();
    await care().getByRole("button", { name: "Clear the index" }).click();
    await expect(line()).toContainText("The index was cleared");
    await expect(care()).toContainText("Messages search can find0");
    const after = (await onDisk()).names;
    expect(after.filter((n) => n.startsWith("index"))).toEqual(["index cleared"]);
    expect(after).toEqual(expect.arrayContaining(before));

    await page.reload();
    await live();
    await expect(page.getByRole("region", { name: "Verify this browser" })).toHaveCount(0);
    await row(world.chats.merged).click();
    await say(world.friend, world.chats.signal, "A heron after the clear");
    await expect(log().getByText("A heron after the clear")).toBeVisible();
    await expect(box).toHaveValue("An unfinished thought");
    await search("heron");
    await expect(dialog()).toContainText("index of this browser was cleared");
    proxy.history = "wait";
    await dialog().getByRole("button", { name: "Rebuild the index" }).click();
    await expect(dialog().getByRole("button", { name: "Rebuilding the index" })).toBeDisabled();
    // The index counts as woken now, and the button still says what is going on.
    await expect(dialog()).not.toContainText("was cleared");
    await expect(dialog().getByRole("button", { name: "Rebuilding the index" })).toBeVisible();
    proxy.history = undefined;
    await expect(dialog().getByRole("button", { name: "Look further back" })).toBeVisible({ timeout: 20_000 });
    await finds("heron", 1);
    await finds("walrus", 0);
    await closeSearch();
    await box.fill("");
});

test("locks with a passphrase, and opens only with it", async () => {
    expect((await onDisk()).keyFields).toEqual(["data", "iv", "wrap"]);
    await page.getByRole("button", { name: "Settings" }).click();
    await page.getByRole("button", { name: "Set a passphrase" }).click();
    await page.getByLabel("New passphrase", { exact: true }).fill(PASSPHRASE);
    await page.getByLabel("New passphrase again").fill("something else");
    await page.getByRole("button", { name: "Turn on the lock" }).click();
    await expect(page.getByRole("alert")).toContainText("aren't the same");
    await page.getByLabel("New passphrase again").fill(PASSPHRASE);
    await page.getByRole("button", { name: "Turn on the lock" }).click();
    await page.getByRole("button", { name: "Lock now" }).click();

    await expect(page.getByRole("heading", { name: "Beepette is locked" })).toBeVisible();
    await expect(page.locator("[data-chat]")).toHaveCount(0);
    const { names, keyFields } = await onDisk();
    expect(keyFields).toEqual(["data", "iv", "rounds", "salt"]);
    for (const id of Object.values(world.chats)) expect(names.join(" ")).not.toContain(id);

    await page.getByLabel("Passphrase").fill("a wrong passphrase");
    await page.getByRole("button", { name: "Unlock" }).click();
    await expect(page.getByRole("alert")).toContainText("That passphrase isn't right.");
    await page.getByLabel("Passphrase").fill(PASSPHRASE);
    await page.getByRole("button", { name: "Unlock" }).click();
    await live();
    await finds("otter", 1);
    await closeSearch();
});

test("still reads and sends encrypted messages after unlocking", async () => {
    await row(world.chats.merged).click();
    await page.locator("#route").click();
    await page.getByRole("menuitemradio", { name: "Signal" }).click();
    const box = page.getByRole("textbox", { name: /^Message / });
    await box.fill("Sent after unlocking");
    await box.press("Control+Enter");
    await until("the message", () =>
        received(world, world.chats.signal).find((m) => m.text === "Sent after unlocking"),
    );
    await say(world.friend, world.chats.signal, "Read after unlocking");
    await expect(log().getByText("Read after unlocking")).toBeVisible();
});

test("deletes the chats when the session is ended elsewhere, and keeps what wasn't sent", async () => {
    await row(world.chats.merged).click();
    const box = page.getByRole("textbox", { name: /^Message / });
    await box.fill("Half a thought");
    await page
        .getByLabel("Files to attach")
        .setInputFiles({ name: "list.txt", mimeType: "text/plain", buffer: Buffer.from("boxes") });
    await expect(page.getByText("list.txt")).toBeVisible();
    expect((await onDisk()).names).toEqual(expect.arrayContaining(["session", "snapshot", "sync"]));

    const { devices } = await world.owner.getDevices();
    const device = devices.find((d) => d.display_name === "Beepette")?.device_id ?? "";
    const auth = { type: "m.login.password", identifier: { type: "m.id.user", user: world.user } };
    // Synapse names a session in its first answer, and wants the password with it in the second.
    const { session } = await world.owner.deleteDevice(device).then(
        () => ({ session: undefined }),
        (e: unknown) => (e as { data: { session?: string } }).data,
    );
    if (session) await world.owner.deleteDevice(device, { ...auth, password: world.password, session });

    // The passphrase still protects what is left.
    await expect(page.getByRole("heading", { name: "Beepette is locked" })).toBeVisible({ timeout: 40_000 });
    const { names } = await onDisk();
    expect(names).toEqual([expect.stringMatching(/^file:/), "key", "left"]);
    await page.getByLabel("Passphrase").fill(PASSPHRASE);
    await page.getByRole("button", { name: "Unlock" }).click();
    await expect(page.getByRole("heading", { name: "Beeper ended this session" })).toBeVisible();
    await expect(page.getByRole("listitem")).toHaveCount(2);
    await expect(page.getByRole("listitem").filter({ hasText: "Half a thought" })).toBeVisible();
    await expect(page.getByText("The otter is back")).toHaveCount(0);
    const saved = page.waitForEvent("download");
    await page.getByRole("button", { name: "Save file" }).click();
    expect((await saved).suggestedFilename()).toBe("list.txt");
});

test("a forgotten passphrase means starting over, with nothing left behind", async () => {
    await page.reload();
    await page.getByRole("button", { name: "I forgot my passphrase" }).click();
    await page.getByRole("button", { name: "Delete and sign in again" }).click();
    await expect(page.getByRole("heading", { name: "Sign in to Beepette" })).toBeVisible();
    await expect(page.getByRole("status")).toContainText("Beeper couldn't be told");
    expect((await onDisk()).names).toEqual(["key"]);
});
