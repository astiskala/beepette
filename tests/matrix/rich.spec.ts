import { expect, test, type Page } from "@playwright/test";
import type { Json } from "../../src/beeper/formats.ts";
import { CLIP, playKlipy } from "../klipy.ts";
import { PROXY_PORT, SYNAPSE } from "../servers.ts";
import { startProxy, type Proxy } from "./proxy.ts";
import {
    createWorld,
    eventFrom,
    openFile,
    received,
    report,
    say,
    sendFile,
    until,
    type World,
    isBroken,
} from "./world.ts";

test.describe.configure({ mode: "serial" });

let world: World;
let proxy: Proxy;
let page: Page;
const problems: string[] = [];
const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR42mP8z8Dwn4GBgYEJRIIBACgOAwEOyVbyAAAAAElFTkSuQmCC",
    "base64",
);

const log = () => page.getByRole("log");
const box = () => page.getByRole("textbox", { name: /^Message / });
const bubble = (text: string | RegExp) => log().locator("[data-msg]").filter({ hasText: text });
const chat = () => world.chats.whatsapp;
const write = async (text: string) => {
    await box().fill(text);
    await box().press("Control+Enter");
};
/** What the friend's app got: the newest message this check accepts. */
const got = (what: string, ok: (content: Record<string, unknown>) => boolean) =>
    until(what, () => eventFrom(world, chat(), (e) => !e.isRedacted() && ok(e.getOriginalContent())));
const tray = () => page.getByRole("list", { name: "Attached files" });
const menu = async (text: string | RegExp, item: string) => {
    // Another client can see a message before this browser knows it was sent, and until then it can't be changed.
    await expect(bubble(text).getByRole("img", { name: /^(Sending|Waiting to send)$/ })).toHaveCount(0);
    await bubble(text).click({ button: "right" });
    await page.getByRole("menuitem", { name: item, exact: true }).click();
};

test.beforeAll(async ({ browser, browserName }) => {
    proxy = startProxy(SYNAPSE, PROXY_PORT);
    world = await createWorld();
    page = await (
        await browser.newContext({ permissions: browserName === "chromium" ? ["microphone"] : [] })
    ).newPage();
    page.on("pageerror", (e) => !isBroken(e.message) && problems.push(e.message));
    page.on("console", (m) => {
        // Safari's engine says it refused a message's styles while reading them, before the app drops them.
        const style = browserName === "webkit" && m.text().startsWith("Refused to apply a stylesheet");
        if (m.type() === "error" && !style && !isBroken(m.text())) problems.push(m.text());
    });
    await page.goto("/");
    await page.getByLabel("Username or email").fill(world.user);
    await page.getByLabel("Password").fill(world.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText("Up to date")).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Verify" }).click();
    await page.getByLabel("Recovery key").fill(world.recoveryKey);
    await page.getByRole("dialog").getByRole("button", { name: "Verify", exact: true }).click();
    await page.locator(`[data-chat="${world.chats.merged}"]`).click();
    await page.locator("#route").click({ timeout: 30_000 });
    await page.getByRole("menuitemradio", { name: "WhatsApp" }).click();
});
test.afterAll(async () => {
    await page.close();
    proxy.close();
    for (const c of [world.owner, world.friend, world.bridge]) c.stopClient();
});
test.afterEach(() => expect(problems).toEqual([]));

test("formatting arrives as Matrix HTML, and plain text stays plain", async () => {
    await write("**Bold** and `code`\n- one\n- two");
    const rich = await got("the formatted message", (c) => String(c.body).startsWith("**Bold**"));
    expect(rich.getContent()).toMatchObject({
        msgtype: "m.text",
        format: "org.matrix.custom.html",
        formatted_body: "<p><strong>Bold</strong> and <code>code</code></p><ul><li>one</li><li>two</li></ul>",
        "m.mentions": {},
    });
    await expect(bubble("Bold and code").locator("strong")).toHaveText("Bold");
    await write("2*3*4");
    const plain = await got("the plain message", (c) => c.body === "2*3*4");
    expect(plain.getContent()).not.toHaveProperty("format");
});

test("marks a message that isn't encrypted, and ignores such an edit", async () => {
    const sealed = await say(world.friend, chat(), "Sealed words");
    await expect(bubble("Sealed words")).toBeVisible();
    const send = (content: object) =>
        fetch(`${SYNAPSE}/_matrix/client/v3/rooms/${chat()}/send/m.room.message/${crypto.randomUUID()}`, {
            method: "PUT",
            headers: { Authorization: `Bearer ${world.friend.getAccessToken()}` },
            body: JSON.stringify({ msgtype: "m.text", ...content }),
        });
    await send({
        body: "* Forged words",
        "m.new_content": { msgtype: "m.text", body: "Forged words" },
        "m.relates_to": { rel_type: "m.replace", event_id: sealed },
    });
    await send({ body: "Open words" });
    await expect(bubble("Open words")).toContainText("Not encrypted");
    await expect(bubble("Sealed words")).toBeVisible();
    await expect(bubble("Sealed words")).not.toContainText("Not encrypted");
    await expect(bubble("Forged words")).toHaveCount(0);
});

test("shows someone else's formatting, and nothing dangerous in it", async () => {
    await world.friend.sendHtmlMessage(
        chat(),
        "fallback",
        `<mx-reply>old quote</mx-reply><h1>Plan</h1><p>See <a href="https://evil.example/x">https://bank.example?login=1</a>
        <a href="javascript:window.hacked=1">click</a> <span data-mx-spoiler>the end</span></p>
        <img src="https://tracker.example/x.png" onerror="window.hacked=1" alt="cat">
        <script>window.hacked=1</script><style>*{display:none}</style><iframe src="https://evil.example"></iframe>
        <b onclick="window.hacked=1" style="position:fixed">bold</b><table><tr><td>cell</td></tr></table>`,
    );
    const b = bubble("Plan");
    await expect(b).toBeVisible();
    await expect(b.getByRole("link")).toHaveCount(1);
    await expect(b.getByRole("link")).toHaveText("https://bank.example?login=1 (goes to evil.example)");
    await expect(b).toContainText("cat");
    await expect(b).toContainText("cell");
    for (const hidden of ["old quote", "hacked", "display", "the end"]) await expect(b).not.toContainText(hidden);
    await expect(b.locator("img, script, style, iframe, [onclick], b, [style]")).toHaveCount(0);
    await b.getByRole("button", { name: "Show hidden text" }).click();
    await expect(b).toContainText("the end");
    expect(await page.evaluate(() => "hacked" in window)).toBe(false);
});

test("shows a locked photo, and refuses a changed file", async () => {
    const image = { msgtype: "m.image", body: "Our **view**", filename: "view.png" };
    const info = { mimetype: "image/png", w: 2, h: 2, size: png.length };
    await sendFile(world.friend, chat(), png, { ...image, info });
    const photo = bubble("Our **view**").getByRole("button", { name: "Open photo view.png" });
    await expect(photo.locator("img")).toBeVisible();
    expect(await photo.locator("img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(2);

    // Claims to be a picture, but it is a page. It must only ever be a download.
    const page1 = Buffer.from("<script>window.hacked=1</script>");
    await sendFile(world.friend, chat(), page1, {
        msgtype: "m.image",
        body: "trick.html",
        info: { mimetype: "text/html", w: 9, h: 9 },
    });
    await expect(log().getByRole("button", { name: "Save trick.html" })).toBeVisible();

    // Claims to be small, and is stopped once it turns out not to be. A click still gets all of it.
    const heavy = Buffer.concat([png, Buffer.alloc(16e6)]);
    await sendFile(world.friend, chat(), heavy, { ...image, body: "Heavy", filename: "heavy.png", info });
    await bubble("Heavy").getByRole("button", { name: "Load photo, size unknown" }).click();
    const full = bubble("Heavy").getByRole("button", { name: "Open photo heavy.png" });
    await expect(full.locator("img")).toBeVisible();

    const id = await sendFile(world.friend, chat(), png, { ...image, body: "Broken", info });
    const file = world.friend.getRoom(chat())?.findEventById(id)?.getContent().file as Record<string, unknown>;
    const other = await sendFile(world.friend, chat(), Buffer.from("else"), { msgtype: "m.file", body: "x.bin" });
    const swapped = world.friend.getRoom(chat())?.findEventById(other)?.getContent().file as unknown as object;
    await world.friend.sendEvent(
        chat(),
        "m.room.message" as never,
        { ...image, body: "Tampered", info, file: { ...swapped, url: file.url } } as never,
    );
    await expect(bubble("Tampered")).toContainText("damaged or was changed");

    const noHash = { ...file };
    delete noHash.hashes;
    await world.friend.sendEvent(
        chat(),
        "m.room.message" as never,
        {
            ...image,
            body: "Photo with an incomplete thumbnail",
            file,
            info: { ...info, size: 2e6, thumbnail_file: noHash },
        } as never,
    );
    const incomplete = bubble("Photo with an incomplete thumbnail");
    await expect(incomplete).toContainText("This file has no integrity hash.");
    await incomplete.getByRole("button", { name: "Open full photo" }).click();
    const viewer = page.getByRole("dialog", { name: "Photo view.png" });
    await expect(viewer.locator("img")).toBeVisible();
    expect(await viewer.locator("img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(2);
    await viewer.getByRole("button", { name: "Close" }).click();
});

test("sends a photo and a file, locked, with one caption", async () => {
    await page.getByLabel("Files to attach").setInputFiles([
        { name: "plan.png", mimeType: "image/png", buffer: png },
        { name: "list.txt", mimeType: "text/plain", buffer: Buffer.from("boxes") },
    ]);
    await expect(tray().getByRole("listitem")).toHaveCount(2);
    await write("The *plan*");
    const photo = await got("the photo", (c) => c.filename === "plan.png");
    expect(photo.getContent()).toMatchObject({
        msgtype: "m.image",
        body: "The *plan*",
        formatted_body: "<p>The <em>plan</em></p>",
        info: { mimetype: "image/png", w: 2, h: 2, size: png.length },
        file: { v: "v2", key: { alg: "A256CTR" } },
    });
    expect(photo.getContent()).not.toHaveProperty("url");
    expect(await openFile(world.friend, photo.getContent().file as never)).toEqual(png);
    const list = await got("the file", (c) => c.filename === "list.txt");
    expect(list.getContent()).toMatchObject({ msgtype: "m.file", body: "list.txt" });
    expect((await openFile(world.friend, list.getContent().file as never)).toString()).toBe("boxes");
    await expect(log().getByRole("button", { name: "Open photo plan.png" }).locator("img")).toBeVisible();
    // Neither the name nor the type may reach the server in the clear.
    expect(proxy.uploads).toEqual([
        { named: false, type: "application/octet-stream" },
        { named: false, type: "application/octet-stream" },
    ]);
    expect([...proxy.writes.keys()].filter((w) => w.includes("upload") && w.includes("media"))).toEqual([
        "POST /_matrix/media/v3/upload",
    ]);
});

test("sends a GIF from KLIPY, locked and marked as a loop", async () => {
    await playKlipy(page);
    await page.getByRole("button", { name: "Add an emoji or GIF" }).click();
    const picker = page.getByRole("dialog", { name: "Choose an emoji or GIF" });
    await picker.getByRole("tab", { name: "GIFs" }).click();
    await picker.getByRole("button", { name: "popular 1 0", exact: true }).click();
    await expect(tray().getByRole("listitem")).toHaveCount(1);
    await write("Hooray");
    const gif = (await got("the GIF", (c) => c.filename === "popular-1-0.mp4")).getContent();
    expect(gif).toMatchObject({
        msgtype: "m.video",
        body: "Hooray",
        info: { mimetype: "video/mp4", size: CLIP.length, "fi.mau.gif": true },
    });
    expect(gif).not.toHaveProperty("url");
    expect(await openFile(world.friend, gif.file as never)).toEqual(CLIP);
});

test("forwards a photo and its caption as a new message with its own key, only where the network takes it", async () => {
    const photo = () => got("the photo", (c) => c.filename === "plan.png");
    const first = await photo();
    await menu("The plan", "Forward");
    const picker = page.getByRole("dialog", { name: "Forward a message" });
    await picker.getByRole("searchbox").fill("dana");
    await picker.getByRole("button", { name: "Dana WhatsApp and Signal" }).click();
    await expect(tray().getByRole("listitem")).toHaveCount(1);
    await expect(box()).toHaveValue("The *plan*");
    const send = page.getByRole("button", { name: "Send", exact: true });
    await page.locator("#route").click();
    await page.getByRole("menuitemradio", { name: "Signal" }).click();
    await expect(send).toBeDisabled();
    await page.locator("#route").click();
    await page.getByRole("menuitemradio", { name: "WhatsApp" }).click();
    expect((await photo()).getId()).toBe(first.getId());
    await send.click();
    await until("the copy", () =>
        eventFrom(world, chat(), (e) => e.getId() !== first.getId() && e.getOriginalContent().filename === "plan.png"),
    );
    const copy = (await photo()).getContent();
    expect(copy).toMatchObject({ body: "The *plan*", msgtype: "m.image" });
    expect(await openFile(world.friend, copy.file as never)).toEqual(png);
    const lock = (c: object) => (c as { file: { url: string; key: { k: string } } }).file;
    expect(lock(copy).url).not.toBe(lock(first.getContent()).url);
    expect(lock(copy).key.k).not.toBe(lock(first.getContent()).key.k);
});

test("shows a sticker and a contact card, and forwards the sticker as one", async () => {
    const info = { mimetype: "image/png", w: 2, h: 2, size: png.length };
    await sendFile(world.friend, chat(), png, { body: "waving cat", info }, "m.sticker");
    const card = Buffer.from("BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Noor Vance\r\nTEL:+1 555 0100\r\nEND:VCARD\r\n");
    const about = { mimetype: "text/vcard", size: card.length };
    await sendFile(world.friend, chat(), card, { msgtype: "m.file", body: "Noor Vance.vcf", info: about });
    await expect(bubble("Noor Vance").getByRole("link", { name: "+1 555 0100" })).toBeVisible();
    const sticker = log().getByRole("img", { name: "Sticker waving cat" });
    await sticker.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Forward" }).click();
    const picker = page.getByRole("dialog", { name: "Forward a message" });
    await picker.getByRole("searchbox").fill("dana");
    await picker.getByRole("button", { name: "Dana WhatsApp and Signal" }).click();
    await expect(tray().getByRole("listitem")).toHaveCount(1);
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const copy = await until("the copy", () => eventFrom(world, chat(), (e) => e.getType() === "m.sticker"));
    expect(copy.getContent()).toMatchObject({ body: "waving cat", info: { mimetype: "image/png" } });
    expect(await openFile(world.friend, copy.getContent().file as never)).toEqual(png);
    await expect(sticker).toHaveCount(2);
});

test("a file whose upload was cut off can be sent again, even after a reload", async () => {
    proxy.failUploads = 10;
    await page.getByLabel("Files to attach").setInputFiles({
        name: "late.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("still here"),
    });
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(bubble("late.txt")).toContainText("Not sent. The file couldn't be uploaded. Can't reach Beeper.");
    await page.reload();
    await expect(page.getByText("Up to date")).toBeVisible({ timeout: 30_000 });
    proxy.failUploads = 0;
    await page.locator(`[data-chat="${world.chats.merged}"]`).click();
    // By keyboard, because the chat can still move as it opens, and then a click lands beside the button.
    await bubble("late.txt").getByRole("button", { name: "Try again" }).press("Enter");
    // Checked apart, to tell a file that never left from one that the friend can't read.
    await expect(bubble("late.txt").getByRole("button", { name: "Try again" })).toHaveCount(0);
    await expect(bubble("late.txt").getByRole("img", { name: /^(Sending|Waiting to send)$/ })).toHaveCount(0);
    const late = await got("the late file", (c) => c.filename === "late.txt");
    expect((await openFile(world.friend, late.getContent().file as never)).toString()).toBe("still here");
    // The copy kept for sending is gone again.
    await expect
        .poll(() =>
            page.evaluate(
                () =>
                    new Promise((resolve) => {
                        const open = indexedDB.open("beepette");
                        open.onsuccess = () => {
                            const keys = open.result.transaction("records").objectStore("records").getAllKeys();
                            keys.onsuccess = () => {
                                open.result.close();
                                resolve(
                                    keys.result.filter((k) => typeof k === "string" && k.startsWith("file:")).length,
                                );
                            };
                        };
                    }),
            ),
        )
        .toBe(0);
});

test("records a voice message in the form networks expect", async ({ browserName }) => {
    test.skip(browserName === "webkit", "Playwright has no stand-in for a microphone here");
    await page.getByRole("button", { name: "Record a voice message" }).click();
    await expect(page.getByText("Recording 0:01")).toBeVisible();
    await page.getByRole("button", { name: "Stop recording" }).click();
    await expect(tray()).toBeVisible();
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const voice = await got("the voice message", (c) => "org.matrix.msc3245.voice" in c);
    const content = voice.getContent();
    expect(content).toMatchObject({ msgtype: "m.audio", info: { mimetype: "audio/ogg; codecs=opus" } });
    const { duration, waveform } = content["org.matrix.msc1767.audio"] as {
        duration: number;
        waveform: number[];
    };
    expect(duration).toBeGreaterThan(500);
    expect(Math.max(...waveform)).toBeLessThanOrEqual(1024);
    expect((await openFile(world.friend, content.file as never)).subarray(0, 4).toString()).toBe("OggS");
});

test("polls and votes go both ways, locked like any message", async () => {
    const POLL = "org.matrix.msc3381.poll.start";
    const VOTE = "org.matrix.msc3381.poll.response";
    const vote = (answers: string[], poll: string) => ({
        "m.relates_to": { rel_type: "m.reference", event_id: poll },
        [VOTE]: { answers },
    });
    await page.getByRole("button", { name: "Make a poll" }).click();
    const form = page.getByRole("dialog", { name: "Make a poll" });
    await form.getByLabel("Question").fill("Which day?");
    await form.getByLabel("Option 1").fill("Friday");
    await form.getByLabel("Option 2").fill("Saturday");
    await form.getByRole("button", { name: "Send poll" }).click();
    const sent = await until("the poll", () => eventFrom(world, chat(), (e) => e.getType() === POLL));
    expect(sent.getWireType()).toBe("m.room.encrypted");
    const start = sent.getContent()[POLL] as { answers: { id: string }[]; max_selections: number };
    expect(start).toMatchObject({ max_selections: 1, question: { "org.matrix.msc1767.text": "Which day?" } });
    const [friday = "", saturday = ""] = start.answers.map((a) => a.id);

    const option = (name: string) => bubble("Which day?").getByRole("button", { name: new RegExp(`^${name},`) });
    await world.friend.sendEvent(chat(), VOTE as never, vote([friday], sent.getId() ?? "") as never);
    await expect(option("Friday")).toHaveAccessibleName("Friday, 1 vote");
    await option("Saturday").click();
    await expect(option("Saturday")).toHaveAccessibleName("Saturday, 1 vote");
    const mine = await until("the vote", () => eventFrom(world, chat(), (e) => e.getType() === VOTE));
    expect(mine.getWireType()).toBe("m.room.encrypted");
    expect(mine.getContent()).toEqual(vote([saturday], sent.getId() ?? ""));
    await option("Friday").click();
    await expect(option("Friday")).toHaveAccessibleName("Friday, 2 votes");
    await expect(option("Saturday")).toHaveAccessibleName("Saturday, 0 votes");
    const moved = await until("the new vote", () =>
        eventFrom(world, chat(), (e) => e.getType() === VOTE && e.getId() !== mine.getId()),
    );
    await report(world, chat(), moved.getId() ?? "", { status: "FAIL_PERMANENT" });
    await expect(option("Saturday")).toHaveAttribute("aria-pressed", "true");
    await expect(bubble("Which day?")).toContainText("Your last vote may not have arrived");
});

test("reactions go both ways, and one the network refuses goes away", async () => {
    const id = await say(world.friend, chat(), "Lunch?");
    await bubble("Lunch?").hover();
    await bubble("Lunch?")
        .getByRole("button", { name: /^React to/ })
        .click();
    await page.getByRole("button", { name: "React with 👍" }).click();
    const reaction = await until("the reaction", () =>
        eventFrom(world, chat(), (e) => e.getType() === "m.reaction" && !e.isRedacted()),
    );
    expect(reaction.getContent()).toEqual({ "m.relates_to": { rel_type: "m.annotation", event_id: id, key: "👍" } });

    const thumb = bubble("Lunch?").getByRole("button", { name: /^👍/ });
    await world.friend.sendEvent(chat(), "m.reaction" as never, reaction.getContent());
    await expect(thumb).toHaveText("👍 2");
    await thumb.click();
    await expect(thumb).toHaveText("👍");
    await until("the reaction to go", () => reaction.isRedacted());

    await bubble("Lunch?").hover();
    await bubble("Lunch?")
        .getByRole("button", { name: /^React to/ })
        .click();
    await page.getByRole("button", { name: "React with 🙏" }).click();
    const refused = await until("the second reaction", () =>
        eventFrom(world, chat(), (e) => e.getType() === "m.reaction" && !e.isRedacted()),
    );
    await expect(bubble("Lunch?")).toContainText("🙏");
    await report(world, chat(), refused.getId() ?? "", { status: "FAIL_PERMANENT" });
    await expect(bubble("Lunch?")).not.toContainText("🙏");
    await expect(page.getByText("Couldn't add 🙏. The network turned it down.")).toBeVisible();
});

test("edits a message, and says when the network refuses the edit", async () => {
    await write("See you at **five**");
    const first = await got("the first version", (c) => c.body === "See you at **five**");
    await menu("See you at five", "Edit");
    await expect(box()).toHaveValue("See you at **five**");
    await write("See you at **six**");
    const edit = await until("the edit", () => eventFrom(world, chat(), (e) => e.isRelation("m.replace")));
    expect(edit.getOriginalContent()).toMatchObject({
        body: "* See you at **six**",
        "m.new_content": { body: "See you at **six**", formatted_body: "<p>See you at <strong>six</strong></p>" },
    });
    expect(edit.getRelation()).toEqual({ rel_type: "m.replace", event_id: first.getId() });
    await expect(bubble("See you at six")).toContainText("Edited");
    await expect(bubble("See you at")).toHaveCount(1);
    await report(world, chat(), edit.getId() ?? "", { status: "FAIL_PERMANENT", message: "Too old to edit" });
    await expect(bubble("See you at six")).toContainText("Edit not sent. Too old to edit");
});

test("an edit that may be lost waits for the person, and can be dropped", async () => {
    await write("Original words");
    await got("the original", (c) => c.body === "Original words");
    proxy.faults = ["lose request"];
    await menu("Original words", "Edit");
    await write("Changed words");
    await expect(bubble("Changed words")).toContainText("Edit may not be sent");
    await bubble("Changed words").getByRole("button", { name: "Drop the edit" }).click();
    await expect(bubble("Original words")).toBeVisible();
    await expect(bubble("Changed words")).toHaveCount(0);
    proxy.lost.clear();
});

test("deletes a message for everyone, once, and never someone else's", async () => {
    await write("Wrong chat, sorry");
    const sent = await got("the message", (c) => c.body === "Wrong chat, sorry");
    await menu("Wrong chat, sorry", "Delete for everyone");
    const ask = page.getByRole("dialog", { name: "Delete message" });
    await expect(ask).toContainText("asks WhatsApp to delete it");
    await ask.getByRole("button", { name: "Delete" }).click();
    await until("the deletion", () => sent.isRedacted());
    await expect(bubble("Wrong chat, sorry")).toHaveCount(0);
    await expect(bubble("Message deleted")).toHaveCount(1);
    const removal = (sent.getUnsigned().redacted_because as { event_id?: string } | undefined)?.event_id ?? "";
    await report(world, chat(), removal, { status: "FAIL_PERMANENT", message: "Too late" });
    await expect(bubble("Message deleted")).toContainText("Not deleted. It may still show on the network. Too late");

    await bubble("Lunch?").click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: "Copy text" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Delete for everyone" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    // One deletion, and one reaction taken back.
    const removals = [...proxy.writes].filter(([w]) => w.includes("/redact/"));
    expect(removals.reduce((n, [, count]) => n + count, 0)).toBe(2);
});

test("a mention reaches the person it names, and an edit doesn't tell them twice", async () => {
    const id = world.chats.whatsapp;
    const friend = world.friend.getSafeUserId();
    const bridge = await world.owner.getStateEvent(id, "m.bridge", "bridge");
    // The app believes only the account's owner here, because this server isn't Beeper's.
    await world.owner.sendStateEvent(
        id,
        "m.bridge" as never,
        { ...bridge, "com.beeper.room_type.v2": "group" } as never,
        "bridge",
    );
    const name = world.bridge.getRoom(id)?.getMember(friend)?.rawDisplayName ?? "";
    await box().pressSequentially(`Hi @${name.slice(0, 3)}`);
    await page.getByRole("option", { name }).click({ timeout: 30_000 });
    await box().press("Control+Enter");
    const link = `<a href="https://matrix.to/#/${encodeURIComponent(friend)}">@${name}</a>`;
    const sent = await got("the mention", (c) => String(c.body).startsWith("Hi @"));
    expect(sent.getContent()).toMatchObject({
        formatted_body: `<p>Hi ${link}</p>`,
        "m.mentions": { user_ids: [friend] },
    });
    await menu("Hi @", "Edit");
    await box().press("End");
    await box().pressSequentially(" again");
    await box().press("Control+Enter");
    const edit = await got("the edit", (c) => "m.new_content" in c && String(c.body).endsWith("again"));
    expect(edit.getOriginalContent()).toMatchObject({
        "m.mentions": {},
        "m.new_content": { formatted_body: `<p>Hi ${link} again</p>`, "m.mentions": { user_ids: [friend] } },
    });
});

test("a large photo brings a smaller one, locked too", async () => {
    const photo = await page.evaluate(async () => {
        const canvas = new OffscreenCanvas(1000, 500);
        const pen = canvas.getContext("2d")!;
        const noise = pen.createImageData(1000, 500);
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
    await page
        .getByLabel("Files to attach")
        .setInputFiles({ name: "large.png", mimeType: "image/png", buffer: Buffer.from(photo, "base64") });
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const sent = await got("the large photo", (c) => c.filename === "large.png");
    const { info, file } = sent.getContent<{ info: { thumbnail_file: Json }; file: Json }>();
    expect(info).toMatchObject({ w: 1000, h: 500, thumbnail_info: { mimetype: "image/jpeg", w: 800, h: 400 } });
    expect(info).not.toHaveProperty("thumbnail_url");
    const small = await openFile(world.friend, info.thumbnail_file);
    expect([...small.subarray(0, 2)]).toEqual([0xff, 0xd8]);
    expect(await openFile(world.friend, file)).toEqual(Buffer.from(photo, "base64"));
});

test("keeps an unfinished message and its reply after a reload, locked on disk", async () => {
    await menu("Hi @", "Reply");
    await box().fill("Half a *thought*");
    const saved = () =>
        page.evaluate(
            () =>
                new Promise<{ found: boolean; open: boolean }>((resolve) => {
                    const open = indexedDB.open("beepette");
                    open.onsuccess = () => {
                        const get = open.result.transaction("records").objectStore("records").get("drafts");
                        get.onsuccess = () => {
                            open.result.close();
                            const text = JSON.stringify(get.result, (_, v: unknown) =>
                                v instanceof ArrayBuffer ? new TextDecoder().decode(v) : v,
                            );
                            resolve({ found: !!get.result, open: !!text && text.includes("thought") });
                        };
                    };
                }),
        );
    await expect.poll(saved).toEqual({ found: true, open: false });
    await page.waitForTimeout(600);
    await page.reload();
    await expect(page.getByText("Up to date")).toBeVisible({ timeout: 30_000 });
    await expect(page.locator(`[data-chat="${world.chats.merged}"]`)).toContainText("Draft: Half a *thought*");
    // When it was written is kept with it.
    await page.getByRole("button", { name: /^Filter chats/ }).click();
    await page.getByRole("menuitemradio", { name: "Drafts", exact: true }).click();
    await expect(page.locator(`[data-chat="${world.chats.merged}"]`).getByRole("time")).toBeVisible();
    await expect(page.locator(`[data-chat="${world.chats.merged}"]`)).toContainText(/To (WhatsApp|Signal)/);
    await page.locator(`[data-chat="${world.chats.merged}"]`).click();
    await expect(box()).toHaveValue("Half a *thought*");
    await box().press("Control+Enter");
    const sent = await got("the finished message", (c) => c.body === "Half a *thought*");
    expect(sent.getContent()["m.relates_to"]).toHaveProperty(["m.in_reply_to", "event_id"]);
    await page.reload();
    await expect(page.getByText("Up to date")).toBeVisible({ timeout: 30_000 });
    await page.locator(`[data-chat="${world.chats.merged}"]`).click();
    await expect(box()).toHaveValue("");
});

test("shows a link's preview, who is typing, and who has read a message", async () => {
    const address = "https://ferry.example/times";
    const preview = { matched_url: address, "og:title": "Ferry times", "og:description": "Harbour to island" };
    await world.friend.sendMessage(chat(), {
        msgtype: "m.text",
        body: `See ${address}`,
        "com.beeper.linkpreviews": [preview],
    } as never);
    const card = bubble(`See ${address}`).getByRole("link", { name: /Ferry times/ });
    await expect(card).toHaveAttribute("href", address);
    await expect(card).toContainText("ferry.example");

    await world.friend.sendTyping(chat(), true, 20_000);
    await expect(page.getByText(/is typing$/)).toBeVisible();
    await world.friend.sendTyping(chat(), false, 0);
    await expect(page.getByText(/is typing$/)).toHaveCount(0);

    await write("Did you see this?");
    const event = await got("the question", (c) => c.body === "Did you see this?");
    await expect(bubble("Did you see this?").getByRole("img", { name: /^Seen/ })).toHaveCount(0);
    const row = page.locator(`[data-chat="${chat()}"], [data-chat="${world.chats.merged}"]`).first();
    await world.friend.sendReadReceipt(event);
    await expect(bubble("Did you see this?").getByRole("img", { name: /^Seen/ })).toBeVisible();
    await expect(row.getByRole("img", { name: /^Seen/ })).toBeVisible();
});

test("tells the others while a message is being written, and stops when it is sent or cleared", async () => {
    const me = () => world.friend.getRoom(chat())?.getMember(world.owner.getSafeUserId())?.typing;
    await box().fill("On my w");
    await until("the notice", me);
    await box().fill("");
    await until("the end of it", () => me() === false);
    await box().fill("On my way");
    await until("the second notice", me);
    await box().press("Control+Enter");
    await until("the message", () => eventFrom(world, chat(), (e) => e.getContent().body === "On my way"));
    await until("the end of the second", () => me() === false);
});

test("hands the account to a second tab with what was being written, and gives it back", async () => {
    await box().fill("Half a thought");
    const second = await page.context().newPage();
    await second.goto("/");
    await second.getByRole("button", { name: "Use Beepette here" }).click();
    await second.locator(`[data-chat="${world.chats.merged}"]`).click();
    await expect(second.getByRole("textbox", { name: /^Message / })).toHaveValue("Half a thought");
    await expect(page.getByRole("heading", { name: "Beepette is open in another tab" })).toBeVisible();
    await expect(second.getByText("Up to date")).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Use Beepette here" }).click();
    await expect(page.getByText("Up to date")).toBeVisible({ timeout: 30_000 });
    await expect(second.getByRole("heading", { name: "Beepette is open in another tab" })).toBeVisible();
    await second.close();
});

/** The bridge's answer to something the app sent. */
const answer = (chatId: string, id: string, status: string, message?: string) =>
    world.bridge.sendEvent(
        chatId,
        "com.beeper.message_send_status" as never,
        { status, ...(message ? { message } : {}), "m.relates_to": { rel_type: "m.reference", event_id: id } } as never,
    );

test("accepts a message request, and changes when messages disappear", async () => {
    const { bridge, chats } = world;
    // The app only trusts these from Beeper's own server or the account itself.
    const set = (type: string, content: object, key: string) =>
        world.owner.sendStateEvent(chats.basic, type as never, content as never, key);
    const record = (request: boolean) => ({
        bridgebot: bridge.getSafeUserId(),
        protocol: { id: "linkedin", displayname: "LinkedIn" },
        "com.beeper.room_type.v2": "dm",
        channel: request ? { "com.beeper.message_request": true } : {},
    });
    const TIMER = "com.beeper.disappearing_timer";
    await set(
        "com.beeper.room_features",
        {
            message_request: { accept_with_button: 2 },
            disappearing_timer: { types: ["", "after_send"], timers: [86_400_000, 604_800_000] },
        },
        "bridge",
    );
    await set("m.bridge", record(true), "bridge");
    await page.getByRole("button", { name: /^Requests/ }).click();
    await page.locator(`[data-chat="${chats.basic}"]`).click();
    const bar = page.getByRole("region", { name: "Message request" });
    await expect(bar).toContainText("Replying accepts it");
    const room = bridge.getRoom(chats.basic)!;
    const find = (type: string) =>
        room
            .getLiveTimeline()
            .getEvents()
            .findLast((e) => e.getType() === type);
    expect(find("com.beeper.accept_message_request")).toBeUndefined();
    await bar.getByRole("button", { name: "Accept" }).click();
    await until("the accepted request", () => find("com.beeper.accept_message_request"));
    await expect(bar.getByRole("button", { name: "Accepting" })).toBeDisabled();
    await set("m.bridge", record(false), "bridge");
    await expect(bar).toHaveCount(0);

    await page.getByRole("button", { name: "Details" }).click();
    const details = page.getByRole("complementary", { name: "Details" });
    const timer = details.getByRole("combobox", { name: "New messages disappear" });
    await timer.selectOption("7 days after they are sent");
    await details.getByRole("button", { name: "Save" }).click();
    const first = await until("the timer", () => find(TIMER));
    expect(first.getContent()).toEqual({ type: "after_send", timer: 604_800_000 });
    await answer(chats.basic, first.getId()!, "SUCCESS");
    await expect(details.getByRole("button", { name: /^Sav/ })).toHaveCount(0);

    await box().fill("Gone in a week");
    await box().press("Control+Enter");
    const said = await until("the message", () =>
        room
            .getLiveTimeline()
            .getEvents()
            .find((e) => e.getContent().body === "Gone in a week"),
    );
    expect(said.getContent()[TIMER]).toEqual({ type: "after_send", timer: 604_800_000 });

    await timer.selectOption("Never");
    await details.getByRole("button", { name: "Save" }).click();
    const second = await until("the second change", () => find(TIMER) !== first && find(TIMER));
    await answer(chats.basic, second.getId()!, "FAIL_PERMANENT", "Only they can change this");
    await expect(details.getByRole("alert")).toHaveText("Only they can change this");
});

test("starts a chat with someone from a group, once the bridge takes it on", async () => {
    const { owner, friend, bridge } = world;
    const record = (kind: "dm" | "group") => ({
        bridgebot: bridge.getSafeUserId(),
        protocol: { id: "discord", displayname: "Discord" },
        "com.beeper.room_type.v2": kind,
    });
    const { room_id: group } = await owner.createRoom({
        name: "Reading club",
        invite: [friend.getSafeUserId(), bridge.getSafeUserId()],
        initial_state: [
            { type: "m.bridge", state_key: "bridge", content: record("group") },
            { type: "m.room.encryption", state_key: "", content: { algorithm: "m.megolm.v1.aes-sha2" } },
        ],
    });
    await friend.joinRoom(group);
    await bridge.joinRoom(group);
    await friend.setDisplayName("Farah");
    await page
        .getByRole("button", { name: /^Inbox/ })
        .first()
        .click();
    await page.locator(`[data-chat="${group}"]`).click();
    const details = page.getByRole("complementary", { name: "Details" });
    if (!(await details.isVisible())) await page.getByRole("button", { name: "Details" }).click();
    await details.getByRole("button", { name: "Farah" }).click();
    await page.getByRole("menuitem", { name: /^Start a chat/ }).click();

    const invited = await until("the invitation", () =>
        friend.getRooms().find((r) => r.getMyMembership() === "invite"),
    );
    const { roomId } = invited;
    await friend.joinRoom(roomId);
    // As the bridge does: the person has the rights to bring its bot in.
    await friend.invite(roomId, bridge.getSafeUserId());
    await bridge.joinRoom(roomId);
    await friend.setRoomName(roomId, "Farah");
    await owner.sendStateEvent(roomId, "m.bridge" as never, record("dm") as never, "bridge");
    await expect(box()).toHaveAccessibleName("Message Farah on Discord", { timeout: 30_000 });
    expect(owner.getRoom(roomId)?.hasEncryptionStateEvent()).toBe(true);
    await write("Hello on our own");
    await until("the message", () => received(world, roomId).some((m) => m.text === "Hello on our own"));
    expect(received(world, group)).toEqual([]);
});

test("renames a group, takes someone out, brings them back, and leaves it", async () => {
    const { owner, friend, bridge } = world;
    const record = {
        bridgebot: bridge.getSafeUserId(),
        protocol: { id: "discord", displayname: "Discord" },
        "com.beeper.bridge_name": "discord",
        "com.beeper.room_type.v2": "group",
    };
    const features = {
        state: { "m.room.name": { level: 2 } },
        member_actions: { invite: 2, kick: 2 },
        delete_chat: true,
    };
    const { room_id: group } = await owner.createRoom({
        name: "Chess club",
        // From version 12 on, whoever made a room may do anything in it.
        room_version: "11",
        invite: [friend.getSafeUserId(), bridge.getSafeUserId()],
        initial_state: [
            { type: "m.bridge", state_key: "bridge", content: record },
            { type: "com.beeper.room_features", state_key: "bridge", content: features },
            { type: "m.room.encryption", state_key: "", content: { algorithm: "m.megolm.v1.aes-sha2" } },
        ],
    });
    await friend.joinRoom(group);
    await bridge.joinRoom(group);
    const room = await until("the group", () => bridge.getRoom(group) ?? undefined);
    const find = (type: string, ok: (content: Record<string, unknown>) => boolean) =>
        until(type, () =>
            room
                .getLiveTimeline()
                .getEvents()
                .findLast((e) => e.getType() === type && e.getSender() === owner.getSafeUserId() && ok(e.getContent())),
        );
    const row = page.locator(`[data-chat="${group}"]`);
    await row.click();
    const details = page.getByRole("complementary", { name: "Details" });
    if (!(await details.isVisible())) await page.getByRole("button", { name: "Details" }).click();

    await details.getByRole("button", { name: "Edit group" }).click();
    const edit = page.getByRole("dialog", { name: "Edit group" });
    await edit.getByLabel("Group name").fill("Chess and tea");
    await edit.getByRole("button", { name: "Save" }).click();
    const renamed = await find("m.room.name", (c) => c.name === "Chess and tea");
    await answer(group, renamed.getId()!, "SUCCESS");
    await expect(edit).toHaveCount(0);
    await expect(row).toContainText("Chess and tea");

    await details.getByRole("button", { name: "Farah" }).click();
    await page.getByRole("menuitem", { name: "Remove from group" }).click();
    const remove = page.getByRole("dialog", { name: "Remove from group" });
    await remove.getByRole("button", { name: "Remove", exact: true }).click();
    const out = await find("m.room.member", (c) => c.membership === "leave");
    expect(out.getStateKey()).toBe(friend.getSafeUserId());
    await answer(group, out.getId()!, "SUCCESS");
    await expect(remove).toHaveCount(0);

    await details.getByRole("button", { name: "Add someone" }).click();
    const add = page.getByRole("dialog", { name: "Add to group" });
    await add.getByRole("radio", { name: "Farah" }).check();
    await add.getByRole("button", { name: "Add Farah" }).click();
    const back = await until("the invitation", () =>
        room
            .getLiveTimeline()
            .getEvents()
            .find(
                (e) =>
                    e.getType() === "m.room.member" &&
                    e.getTs() > out.getTs() &&
                    e.getContent().membership === "invite",
            ),
    );
    expect(back.getStateKey()).toBe(friend.getSafeUserId());
    await answer(group, back.getId()!, "FAIL_PERMANENT", "They don't accept invitations");
    await expect(add.getByRole("alert")).toHaveText("They don't accept invitations");
    await add.getByRole("button", { name: "Cancel" }).click();

    // As in a Telegram channel, members may write nothing but this request, and that only once the bridge looks again.
    const rights = (level: number) =>
        ({
            users: { [bridge.getSafeUserId()]: 100 },
            events_default: 50,
            events: { "com.beeper.delete_chat": level },
        }) as never;
    await owner.sendStateEvent(group, "m.room.power_levels" as never, rights(95), "");
    const viewed: string[] = [];
    proxy.bridge = async ({ method, bridge: name, path }) => {
        viewed.push(`${method} ${name} ${decodeURIComponent(path)}`);
        await bridge.sendStateEvent(group, "m.room.power_levels" as never, rights(0), "");
        return { body: {} };
    };

    await details.getByRole("button", { name: "Leave and delete" }).click();
    const leave = page.getByRole("dialog", { name: "Delete chat" });
    await leave.getByRole("button", { name: "Leave and delete" }).click();
    const asked = await find("com.beeper.delete_chat", () => true);
    expect(asked.getContent()).toEqual({});
    expect(viewed).toEqual([`POST discord viewing_chat/${group}`]);
    proxy.bridge = undefined;
    // The bridge leaves the group, and then takes the room away.
    await owner.leave(group);
    await expect(leave).toHaveCount(0);
    await expect(row).toHaveCount(0);
});

test("shows an encrypted thread, and follows what is added and deleted", async () => {
    await page.locator(`[data-chat="${world.chats.merged}"]`).click();
    const root = await say(world.friend, chat(), "Who brings the lanterns?");
    const answer = async (body: string, relation: object) =>
        (
            await world.friend.sendEvent(
                chat(),
                "m.room.message" as never,
                { msgtype: "m.text", body, "m.relates_to": relation } as never,
            )
        ).event_id;
    const inThread = { rel_type: "m.thread", event_id: root, is_falling_back: true };
    await answer("Only an ordinary reply", { "m.in_reply_to": { event_id: root } });
    const first = await answer("I have two lanterns", { ...inThread, "m.in_reply_to": { event_id: root } });
    await bubble("Who brings the lanterns?")
        .getByRole("button", { name: /^Open the thread with 1 reply/ })
        .click();
    const thread = page.getByRole("complementary", { name: "Thread" });
    await expect(thread.locator("[data-msg]")).toHaveCount(2);
    await expect(thread).toContainText("I have two lanterns");
    await answer("And matches", { ...inThread, "m.in_reply_to": { event_id: first } });
    await expect(thread).toContainText("And matches");
    await expect(thread).toContainText("2 replies");
    await world.friend.redactEvent(chat(), first);
    await expect(thread).toContainText("1 reply");
    await expect(thread.locator("[data-msg]")).toHaveCount(2);
    await thread.getByRole("button", { name: "Close thread" }).click();
    await expect(thread).toHaveCount(0);

    // Activity finds it from the index, once it has to do with the person.
    await page
        .getByRole("navigation")
        .getByRole("button", { name: /^Activity/ })
        .click();
    await page.getByRole("tab", { name: /^Threads/ }).click();
    const listed = page.getByRole("list", { name: "Activity" }).getByRole("listitem").filter({ hasText: "lanterns" });
    await expect(page.getByText("No threads")).toBeVisible();
    await page.getByRole("checkbox", { name: "Include threads you aren't in" }).check();
    await expect(listed).toContainText("1 reply");
    await page.getByRole("checkbox", { name: "Include threads you aren't in" }).uncheck();
    const me = world.owner.getSafeUserId();
    const last = await world.friend.sendEvent(
        chat(),
        "m.room.message" as never,
        { msgtype: "m.text", body: "Can you?", "m.mentions": { user_ids: [me] }, "m.relates_to": inThread } as never,
    );
    await expect(listed).toContainText("Can you?");
    await expect(listed).toContainText("2 replies");
    await expect(listed).toContainText("Mentioned you");
    await listed.getByRole("button").click();
    await expect(thread.locator("[data-msg]")).toHaveCount(3);
    await world.friend.redactEvent(chat(), last.event_id);
    await expect(listed).toHaveCount(0);
    await thread.getByRole("button", { name: "Close thread" }).click();
    await page
        .getByRole("navigation")
        .getByRole("button", { name: /^Inbox/ })
        .click();
});

test("replies in a thread of the chat it is in, wherever other messages go", async () => {
    await page.locator(`[data-chat="${world.chats.merged}"]`).click();
    const root = await say(world.friend, chat(), "Who drives on Saturday?");
    await bubble("Who drives on Saturday?").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Reply in thread" }).click();
    const thread = page.getByRole("complementary", { name: "Thread" });
    const write = thread.getByRole("textbox", { name: "Reply in this thread on WhatsApp" });
    await expect(write).toBeFocused();
    // A newer message on another network moves the chat's composer there, but not the thread's.
    await say(world.friend, world.chats.signal, "Something else entirely");
    await expect(log().first()).toContainText("Something else entirely");
    const sent = (text: string) =>
        until(text, () => eventFrom(world, chat(), (e) => !e.isRedacted() && e.getOriginalContent().body === text));
    await write.fill("I can");
    await write.press("Control+Enter");
    const first = await sent("I can");
    expect(first.getWireType()).toBe("m.room.encrypted");
    const relation = { rel_type: "m.thread", event_id: root, is_falling_back: true };
    expect(first.getWireContent()["m.relates_to"]).toEqual({ ...relation, "m.in_reply_to": { event_id: root } });
    await expect(thread).toContainText("1 reply");
    await expect(thread.locator("[data-msg]")).toHaveCount(2);
    // The next reply points at this one only once this browser knows its id.
    await expect(thread.getByRole("img", { name: /^(Sending|Waiting to send)$/ })).toHaveCount(0);
    await write.fill("From nine");
    await write.press("Control+Enter");
    const second = await sent("From nine");
    expect(second.getWireContent()["m.relates_to"]).toEqual({
        ...relation,
        "m.in_reply_to": { event_id: first.getId() },
    });
    await expect(thread.locator("[data-msg]")).toHaveCount(3);
    await world.friend.redactEvent(chat(), root);
    await expect(thread).toContainText("this thread takes no more replies");
    await expect(write).toHaveCount(0);
    await thread.getByRole("button", { name: "Close thread" }).click();
});
