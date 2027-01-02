// @vitest-environment happy-dom
import { MatrixEvent, type Room } from "matrix-js-sdk";
import { DecryptionFailureCode } from "matrix-js-sdk/lib/crypto-api";
import { describe, expect, it, vi } from "vitest";
import type { Json } from "../beeper/formats.ts";
import { isMessage, myReaction, newestReaction, toMessage } from "./messages.ts";
import {
    BOT,
    bridged,
    FRIEND,
    ME,
    member,
    people,
    raw,
    state,
    STRANGER,
    testClient,
    testRoom,
    text,
} from "./testing.ts";

const room = (events: Json[], states = [...people(), bridged()]) => testRoom(testClient(), [...states, ...events]);
const messages = (r: Room) =>
    r
        .getLiveTimeline()
        .getEvents()
        .filter(isMessage)
        .map((e) => toMessage(r, e, ME));
const only = async (content: Json, sender = FRIEND) =>
    messages(await room([raw("m.room.message", sender, content)]))[0]!;
const body = async (content: Json) => (await only(content)).body;
const relate = (rel_type: string, event_id: unknown, more: Json = {}) => ({
    "m.relates_to": { rel_type, event_id, ...more },
});
const status = (sender: string, about: Json, content: Json) =>
    raw("com.beeper.message_send_status", sender, { ...content, ...relate("m.reference", about.event_id) });

describe("edits", () => {
    const CIPHER = { algorithm: "m.megolm.v1.aes-sha2" };
    const change = (sender: string, of: Json) =>
        text(sender, "* at eight", {
            "m.new_content": { msgtype: "m.text", body: "at eight" },
            ...relate("m.replace", of.event_id),
        });
    /** What is shown of a message after an edit, with those of the two that were encrypted. */
    const shown = async (by: string, encrypted: { message?: boolean; edit?: boolean }) => {
        const said = text(FRIEND, "at six");
        const r = await room([said]);
        const e = r.findEventById(String(said.event_id))!;
        const edit = new MatrixEvent(change(by, said));
        if (encrypted.message) e.makeEncrypted("m.room.encrypted", CIPHER, "", "");
        if (encrypted.edit) edit.makeEncrypted("m.room.encrypted", CIPHER, "", "");
        e.makeReplaced(edit);
        const { body, edited } = toMessage(r, e, ME);
        return [body.kind === "text" && body.text, edited];
    };
    it("count if they are as safe as their message", async () => {
        expect(await shown(FRIEND, {})).toEqual(["at eight", true]);
        expect(await shown(FRIEND, { message: true, edit: true })).toEqual(["at eight", true]);
    });
    it("don't count unencrypted on an encrypted message, or from someone else", async () => {
        expect(await shown(FRIEND, { message: true })).toEqual(["at six", undefined]);
        expect(await shown(STRANGER, {})).toEqual(["at six", undefined]);
    });
});

describe("a message that isn't encrypted", () => {
    const unencrypted = async (states: Json[], sealed = false) => {
        const said = text(FRIEND, "hi");
        const r = await room([said], [...people(), bridged(), ...states]);
        const e = r.findEventById(String(said.event_id))!;
        if (sealed) e.makeEncrypted("m.room.encrypted", {}, "", "");
        return toMessage(r, e, ME).unencrypted;
    };
    it("is marked only in an encrypted chat", async () => {
        const encryption = state("m.room.encryption", { algorithm: "m.megolm.v1.aes-sha2" });
        expect(await unencrypted([encryption])).toBe(true);
        expect(await unencrypted([encryption], true)).toBeUndefined();
        expect(await unencrypted([])).toBeUndefined();
    });
});

describe("delivery", () => {
    const said = text(ME, "hello");

    it("follows the bridge's newest report", async () => {
        const reports = [
            status(BOT, said, { status: "PENDING" }),
            status(BOT, said, { status: "SUCCESS" }),
            status(BOT, said, { status: "FAIL_PERMANENT", message: "Not connected" }),
        ];
        const after = async (n: number) => messages(await room([said, ...reports.slice(0, n)]))[0]!;
        expect((await after(0)).delivery).toBe("accepted");
        expect((await after(1)).delivery).toBe("sending");
        expect((await after(2)).delivery).toBe("sent");
        expect(await after(3)).toMatchObject({ delivery: "failed", problem: "Not connected" });
    });
    it.each([FRIEND, STRANGER, ME])("ignores a report from %s, who is not the bridge", async (sender) => {
        const fake = status(sender, said, { status: "FAIL_PERMANENT", message: "Call this number" });
        const [m] = messages(await room([said, fake]));
        expect(m).toMatchObject({ delivery: "accepted" });
        expect(m).not.toHaveProperty("problem");
    });
    it("says when the network turned down a reaction", async () => {
        const hi = text(FRIEND, "hi");
        const reaction = raw("m.reaction", ME, relate("m.annotation", hi.event_id, { key: "👍" }));
        const refused = status(BOT, reaction, { status: "FAIL_PERMANENT" });
        expect(messages(await room([hi, reaction]))[0]?.reactions).toEqual([
            { key: "👍", label: "👍", count: 1, mine: true, by: ["You"] },
        ]);
        expect(messages(await room([hi, reaction, refused]))[0]).not.toHaveProperty("reactions");
    });
});

describe("names", () => {
    const profile = (displayname: string, more: Json = {}) => ({
        "com.beeper.per_message_profile": { id: "x", displayname, ...more },
    });
    const hello = { msgtype: "m.text", body: "hello" };

    it("takes a name from the message when the bridge sent it", async () => {
        for (const sender of [FRIEND, BOT]) {
            expect((await only({ ...hello, ...profile("Channel") }, sender)).senderName).toBe("Channel");
        }
    });
    it("ignores a name from someone the bridge doesn't speak for", async () => {
        const states = [...people(), member(STRANGER, "Sam"), bridged()];
        const claimed = raw("m.room.message", STRANGER, { ...hello, ...profile("Dana Reyes") });
        expect(messages(await room([claimed], states))[0]?.senderName).toBe("Sam");
        expect(messages(await room([claimed], [member(STRANGER, "Sam")]))[0]?.senderName).toBe("Sam");
    });
    it("leaves out the name the bridge repeats in the words", async () => {
        const named = profile("Ann & Co", { has_fallback: true });
        expect(await body({ ...hello, body: "Ann & Co: hello", ...named })).toEqual({ kind: "text", text: "hello" });
        expect(
            await body({
                msgtype: "m.text",
                body: "Ann & Co: **hello**",
                format: "org.matrix.custom.html",
                formatted_body: "<strong data-mx-profile-fallback>Ann &amp; Co: </strong><b>hello</b>",
                ...named,
            }),
        ).toEqual({ kind: "text", text: "hello", rich: [{ tag: "b", children: ["hello"] }] });
    });
    it("keeps the words when there is no name in front to leave out", async () => {
        expect(await body({ ...hello, ...profile("Ann", { has_fallback: true }) })).toMatchObject({ text: "hello" });
        expect(await body({ ...hello, body: "Ann: hello", ...profile("Ann") })).toMatchObject({ text: "Ann: hello" });
    });
});

describe("what a message holds", () => {
    const reply = { "m.relates_to": { "m.in_reply_to": { event_id: "$q" } } };

    it("shows words, notices, and what it can't show", async () => {
        expect(await body({ msgtype: "m.text", body: "hi" })).toEqual({ kind: "text", text: "hi" });
        expect(await body({ msgtype: "m.emote", body: "waves" })).toEqual({ kind: "text", text: "* waves" });
        expect(await body({ msgtype: "m.notice", body: "joined" })).toEqual({ kind: "notice", text: "joined" });
        expect(await body({ msgtype: "m.new", body: "x" })).toMatchObject({ kind: "unsupported", text: "x" });
        expect(await body({ msgtype: "m.image", body: "x", "com.beeper.view_limited": {} })).toMatchObject({
            kind: "unsupported",
        });
        expect(await body({})).toMatchObject({ kind: "unsupported" });
    });
    it("keeps a line the person quoted themself, which only looks like what older apps add", async () => {
        const reply = { "m.relates_to": { "m.in_reply_to": { event_id: "$x" } } };
        for (const words of ["> all of it", "> one\n\ntwo", "> <@a:b> no blank line"]) {
            expect(await body({ msgtype: "m.text", body: words, ...reply })).toMatchObject({ text: words });
        }
    });
    it("leaves the quoted message out of a reply", async () => {
        const quoted = "> <@a:b> first\n> second\n\nanswer";
        expect(await body({ msgtype: "m.text", body: quoted, ...reply })).toMatchObject({ text: "answer" });
        expect(await body({ msgtype: "m.text", body: quoted })).toMatchObject({ text: quoted });
    });
    it("reads a file, with its caption only if it has one", async () => {
        const photo = {
            msgtype: "m.image",
            body: "Look",
            filename: "a.jpg",
            info: { mimetype: "image/jpeg", w: 4, h: 3 },
        };
        const shown = { kind: "image", name: "a.jpg", mime: "image/jpeg", width: 4, height: 3 };
        expect(await body(photo)).toEqual({ ...shown, caption: "Look" });
        expect(await body({ ...photo, body: "a.jpg" })).toEqual(shown);
        expect(await body({ ...photo, body: "> <@a:b> x\n\na.jpg", ...reply })).toEqual(shown);
        const html = { format: "org.matrix.custom.html", formatted_body: "<mx-reply>x</mx-reply>a.jpg" };
        expect(await body({ ...photo, body: "> <@a:b> x\n\na.jpg", ...html, ...reply })).toEqual(shown);
    });
    it("reads sizes, lengths and loudness, and ignores nonsense", async () => {
        const voice = {
            msgtype: "m.audio",
            body: "v.ogg",
            info: { mimetype: "audio/ogg", size: 9, duration: 1500 },
            "org.matrix.msc3245.voice": {},
            "org.matrix.msc1767.audio": { waveform: [0, 512, 4096, "x"] },
        };
        expect(await body(voice)).toEqual({
            kind: "voice",
            name: "v.ogg",
            mime: "audio/ogg",
            bytes: 9,
            seconds: 1.5,
            levels: [0, 0.5, 1, 0],
        });
        expect(await body({ msgtype: "m.file", info: { size: -1, duration: "x" } })).toEqual({
            kind: "file",
            name: "File",
            mime: "",
        });
        expect(
            await body({ msgtype: "m.video", body: "g", info: { "fi.mau.gif": true, thumbnail_url: "mxc://a/b" } }),
        ).toEqual({ kind: "video", name: "g", mime: "", loops: true, preview: true });
    });
    it("knows whether a photo's smaller picture is large enough to show in its place", async () => {
        const photo = (w: number, h: number) =>
            body({ msgtype: "m.image", body: "x", info: { thumbnail_url: "mxc://a/b", thumbnail_info: { w, h } } });
        expect(await photo(480, 800)).toMatchObject({ preview: true, sharp: true });
        expect(await photo(320, 240)).not.toHaveProperty("sharp");
    });
    it("shows stickers, and names a poll it can't read", async () => {
        const list = messages(
            await room([
                raw("m.sticker", FRIEND, { body: "cat", info: { mimetype: "image/webp" } }),
                raw("org.matrix.msc3381.poll.start", FRIEND, {}),
                raw("m.room.topic", FRIEND, { topic: "x" }, { state_key: "" }),
                raw("m.reaction", FRIEND, {}),
            ]),
        );
        expect(list.map((m) => m.body.kind)).toEqual(["sticker", "unsupported"]);
    });
    it("shows a message it can't unlock yet as locked", async () => {
        const [m] = messages(await room([raw("m.room.encrypted", FRIEND, { ciphertext: "x" })]));
        expect(m?.body).toEqual({ kind: "locked", reason: "Unlocking this message." });
    });
    it("blames a missing key only when that is why it can't be unlocked", async () => {
        const chat = await room([raw("m.room.encrypted", FRIEND, { ciphertext: "x" })]);
        const e = chat.getLiveTimeline().getEvents().at(-1)!;
        vi.spyOn(e, "isDecryptionFailure").mockReturnValue(true);
        const why = vi.spyOn(e, "decryptionFailureReason", "get");
        const reasonFor = (code: DecryptionFailureCode | null) => {
            why.mockReturnValue(code);
            return toMessage(chat, e, ME).body;
        };
        const missing = { kind: "locked", reason: "The key for this message hasn't reached this browser yet." };
        expect(reasonFor(DecryptionFailureCode.MEGOLM_UNKNOWN_INBOUND_SESSION_ID)).toEqual(missing);
        // The library is still looking in the backup when it reports these.
        expect(reasonFor(DecryptionFailureCode.HISTORICAL_MESSAGE_WORKING_BACKUP)).toEqual(missing);
        expect(reasonFor(DecryptionFailureCode.HISTORICAL_MESSAGE_BACKUP_UNCONFIGURED)).toEqual(missing);
        const unexplained = { kind: "locked", reason: "This browser couldn't unlock it." };
        for (const code of [DecryptionFailureCode.UNKNOWN_ERROR, DecryptionFailureCode.UNKNOWN_SENDER_DEVICE, null]) {
            expect(reasonFor(code)).toEqual(unexplained);
        }
    });
    it("says that something locked may not be a message when it refers to another", async () => {
        const about = { rel_type: "m.reference", event_id: "$poll" };
        const chat = await room([raw("m.room.encrypted", ME, { ciphertext: "x", "m.relates_to": about })]);
        const e = chat.getLiveTimeline().getEvents().at(-1)!;
        vi.spyOn(e, "isDecryptionFailure").mockReturnValue(true);
        const { body } = toMessage(chat, e, ME);
        expect(body).toMatchObject({ kind: "locked", reason: expect.stringContaining("may be a vote") as string });
    });
});

describe("link previews", () => {
    const link = (more: Json = {}) => ({
        matched_url: "https://ferry.example/times",
        "og:title": "Ferry times",
        ...more,
    });
    const said = (previews: unknown, body = "See https://ferry.example/times") =>
        only({ msgtype: "m.text", body, "com.beeper.linkpreviews": previews });
    it("keeps the words, and that there is a picture", async () => {
        const full = link({
            "og:description": "Harbour to island",
            "og:site_name": "Ferries",
            "og:image": "mxc://a/b",
        });
        expect((await said([full])).links).toEqual([
            {
                href: "https://ferry.example/times",
                title: "Ferry times",
                about: "Harbour to island",
                picture: 0,
            },
        ]);
        const locked = link({ "beeper:image:encryption": { url: "mxc://a/b" } });
        expect((await said([{ matched_url: "x" }, locked])).links).toMatchObject([{ picture: 1 }]);
    });
    it("reads an address without its start, as some networks send it", async () => {
        const m = await said([link({ matched_url: "ferry.example/times" })], "ferry.example/times is right");
        expect(m.links).toMatchObject([{ href: "https://ferry.example/times" }]);
    });
    it.each([
        ["an address that isn't in the message", link({ matched_url: "https://bank.example" })],
        ["a script", link({ matched_url: "javascript:alert(1)" })],
        ["nothing to say", { matched_url: "https://ferry.example/times" }],
        ["something malformed", 5],
    ])("leaves out %s", async (_, preview) => {
        expect(await said([preview], "https://ferry.example/times javascript:alert(1)")).not.toHaveProperty("links");
        expect(await said(preview)).not.toHaveProperty("links");
    });
    it.each([
        ["https://bank.example", "https://bank.example.evil.example/x"],
        ["evil.example", "notevil.example is down"],
        ["evil.example", "https://good.example/?to=evil.example"],
    ])("leaves out %s, which is only a part of %s", async (matched_url, body) => {
        expect(await said([link({ matched_url })], body)).not.toHaveProperty("links");
    });
    it("knows an address in brackets, or written in capitals", async () => {
        const [a, b] = ["ferry.example/times", "https://ferry.example/times"];
        expect(await said([link({ matched_url: a })], `Look (${a}).`)).toMatchObject({ links: [{ href: b }] });
        const loud = "HTTPS://Ferry.example/times";
        expect(await said([link({ matched_url: loud })], `${loud}!`)).toMatchObject({ links: [{ href: b }] });
    });
    it("isn't held up by a message made to be slow to read", async () => {
        const from = performance.now();
        await said([link({ matched_url: "ferry.example" })], `a${"!".repeat(60_000)}.a`);
        expect(performance.now() - from).toBeLessThan(500);
    });
    it("shows no more than three", async () => {
        expect((await said(Array.from({ length: 9 }, () => link()))).links).toHaveLength(1);
        const many = Array.from({ length: 9 }, (_, i) => link({ matched_url: `https://a.example/${i}` }));
        expect((await said(many, many.map((x) => x.matched_url).join(" "))).links).toHaveLength(3);
    });
});

describe("a location", () => {
    const place = { msgtype: "m.location", body: "Location: Harbour\nPier 4" };
    it("keeps the words and where it is", async () => {
        expect(await body({ ...place, geo_uri: "geo:59.911,10.757;u=20" })).toEqual({
            kind: "location",
            text: "Location: Harbour\nPier 4",
            at: { lat: 59.911, long: 10.757 },
        });
    });
    it.each(["geo:91,10", "geo:a,b", "https://elsewhere.example", undefined])(
        "ignores the place %s",
        async (geo_uri) => {
            expect(await body({ ...place, geo_uri })).toEqual({ kind: "location", text: place.body });
        },
    );
});

describe("a poll", () => {
    const START = "org.matrix.msc3381.poll.start";
    const words = (t: string) => ({ "org.matrix.msc1767.text": t });
    const start = (more: Json = {}) => ({
        [START]: {
            kind: "org.matrix.msc3381.poll.disclosed",
            max_selections: 1,
            question: words("Which day?"),
            answers: [
                { id: "a", ...words("Friday") },
                { id: "b", ...words("Saturday") },
            ],
            ...more,
        },
    });
    const vote = (sender: string, poll: Json, ...answers: unknown[]) =>
        raw("org.matrix.msc3381.poll.response", sender, {
            ...relate("m.reference", poll.event_id),
            "org.matrix.msc3381.poll.response": { answers },
        });
    const end = (sender: string, poll: Json) =>
        raw("org.matrix.msc3381.poll.end", sender, relate("m.reference", poll.event_id));
    const shown = async (events: Json[]) => {
        const list = messages(await room(events));
        expect(list).toHaveLength(1);
        return list[0]?.body;
    };
    const counts = (b: unknown) =>
        (b as { options: { count: number; mine: boolean }[] }).options.map((o) => `${o.count}${o.mine ? " mine" : ""}`);

    it("counts each person's newest vote", async () => {
        const poll = raw(START, FRIEND, start());
        const b = await shown([poll, vote(ME, poll, "a"), vote(STRANGER, poll, "a"), vote(ME, poll, "b")]);
        expect(b).toEqual({
            kind: "poll",
            question: "Which day?",
            options: [
                { id: "a", text: "Friday", count: 1, mine: false },
                { id: "b", text: "Saturday", count: 1, mine: true },
            ],
            most: 1,
            voters: 2,
        });
    });
    it("reads one a bridge sends as an ordinary message", async () => {
        const poll = raw("m.room.message", FRIEND, { msgtype: "m.text", body: "Open WhatsApp to vote", ...start() });
        expect(counts(await shown([poll, vote(ME, poll, "a")]))).toEqual(["1 mine", "0"]);
    });
    it("leaves out answers it doesn't have, repeated ones, and more than are allowed", async () => {
        const poll = raw(START, FRIEND, start());
        expect(counts(await shown([poll, vote(ME, poll, "x", 5, "b", "b", "a")]))).toEqual(["0", "1 mine"]);
        const cleared = await shown([poll, vote(ME, poll, "a"), vote(ME, poll)]);
        expect(cleared).toMatchObject({ voters: 0 });
    });
    it("ends when its author says so, and later votes don't count", async () => {
        const poll = raw(START, FRIEND, start());
        const votes = [vote(ME, poll, "a"), end(FRIEND, poll), vote(ME, poll, "b")];
        const b = await shown([poll, ...votes]);
        expect(b).toMatchObject({ ended: true });
        expect(counts(b)).toEqual(["1 mine", "0"]);
        expect(await shown([poll, end(STRANGER, poll)])).not.toHaveProperty("ended");
    });
    it("hides the count until the end when its author wants that", async () => {
        const poll = raw(START, FRIEND, start({ kind: "org.matrix.msc3381.poll.undisclosed" }));
        const open = await shown([poll, vote(STRANGER, poll, "a"), vote(ME, poll, "b")]);
        expect(open).toMatchObject({ secret: true });
        expect(counts(open)).toEqual(["0", "0 mine"]);
        expect(counts(await shown([poll, vote(STRANGER, poll, "a"), end(FRIEND, poll)]))).toEqual(["1", "0"]);
    });
    it("drops a vote the network turned down, and says so", async () => {
        const poll = raw(START, FRIEND, start());
        const [first, second] = [vote(ME, poll, "a"), vote(ME, poll, "b")];
        const refused = status(BOT, second, { status: "FAIL_PERMANENT" });
        const b = await shown([poll, first, second, refused]);
        expect(counts(b)).toEqual(["1 mine", "0"]);
        expect(b).toMatchObject({ refused: true });
    });
    it("stays open when the network didn't take its end", async () => {
        const poll = raw(START, ME, start());
        const over = end(ME, poll);
        const b = await shown([poll, over, status(BOT, over, { status: "FAIL_PERMANENT" })]);
        expect(b).not.toHaveProperty("ended");
    });
    it.each([{ answers: [] }, { answers: "x" }, { question: {} }])("can't show one with %j", async (more) => {
        expect(await shown([raw(START, FRIEND, start(more))])).toEqual({ kind: "unsupported", what: "a poll" });
    });
});

describe("replies, edits and reactions", () => {
    it("quotes the message it answers, or says it isn't loaded", async () => {
        const q = text(FRIEND, "Lunch?");
        const answer = (id: unknown) =>
            raw("m.room.message", ME, {
                msgtype: "m.text",
                body: "Yes",
                "m.relates_to": { "m.in_reply_to": { event_id: id } },
            });
        const list = messages(await room([q, answer(q.event_id), answer("$gone")]));
        expect(list[1]?.replyTo).toEqual({ id: q.event_id, senderName: "Dana Reyes", text: "Lunch?" });
        expect(list[2]?.replyTo).toMatchObject({ senderName: "Earlier message" });
    });
    it("quotes the start of a thread rather than the message before it", async () => {
        const [q, other] = [text(FRIEND, "Lunch?"), text(FRIEND, "Or dinner")];
        const inThread = (more: Json) =>
            raw("m.room.message", FRIEND, {
                msgtype: "m.text",
                body: "Yes",
                ...relate("m.thread", q.event_id, { "m.in_reply_to": { event_id: other.event_id }, ...more }),
            });
        const list = messages(await room([q, other, inThread({ is_falling_back: true }), inThread({})]));
        expect(list.map((m) => m.replyTo?.text)).toEqual([undefined, undefined, "Lunch?", "Or dinner"]);
        expect(list.map((m) => m.thread)).toEqual([undefined, undefined, q.event_id, q.event_id]);
    });
    it("knows a thread only by its own relation, also while the words are locked", async () => {
        const q = text(FRIEND, "Lunch?");
        const related = (type: string, relation: Json) =>
            raw(type, FRIEND, { msgtype: "m.text", body: "x", ...relation });
        const inThread = relate("m.thread", q.event_id);
        const list = messages(
            await room([
                q,
                related("m.room.message", { "m.relates_to": { "m.in_reply_to": { event_id: q.event_id } } }),
                related("m.room.encrypted", inThread),
                related("m.room.message", relate("m.thread", 7)),
                related("m.room.message", relate("m.thread", undefined)),
                { ...related("m.room.message", relate("m.thread", "$self")), event_id: "$self" },
            ]),
        );
        expect(list.map((m) => m.thread)).toEqual([undefined, undefined, q.event_id, undefined, undefined, undefined]);
        expect(list[2]?.body.kind).toBe("locked");
    });
    it("names who reacted", async () => {
        const hi = text(FRIEND, "hi");
        const by = (sender: string) => raw("m.reaction", sender, relate("m.annotation", hi.event_id, { key: "👍" }));
        const [m] = messages(await room([hi, by(FRIEND), by(ME)]));
        expect(m?.reactions).toEqual([{ key: "👍", label: "👍", count: 2, mine: true, by: ["Dana Reyes", "You"] }]);
    });
    it("shows the newest version of an edited message, from its own sender only", async () => {
        const first = text(FRIEND, "teh");
        const edit = (sender: string, words: string) =>
            raw("m.room.message", sender, {
                msgtype: "m.text",
                body: `* ${words}`,
                "m.new_content": { msgtype: "m.text", body: words },
                ...relate("m.replace", first.event_id),
            });
        const list = messages(await room([first, edit(FRIEND, "the"), edit(ME, "forged")]));
        expect(list).toHaveLength(1);
        expect(list[0]).toMatchObject({ body: { text: "the" }, edited: true });
    });
    it("counts the same emoji once per person, with or without its colour mark", async () => {
        const hi = text(FRIEND, "hi");
        const reaction = (sender: string, key: string, more: Json = {}) =>
            raw("m.reaction", sender, { ...relate("m.annotation", hi.event_id, { key }), ...more });
        const r = await room([
            hi,
            reaction(FRIEND, "❤️"),
            reaction(ME, "❤"),
            reaction(FRIEND, "mxc://a/b", { "com.beeper.reaction.shortcode": ":party:" }),
        ]);
        expect(messages(r)[0]?.reactions).toEqual([
            { key: "❤️", label: "❤️", count: 2, mine: true, by: ["Dana Reyes", "You"] },
            { key: "mxc://a/b", label: ":party:", count: 1, mine: false, by: ["Dana Reyes"] },
        ]);
        expect(myReaction(r, String(hi.event_id), ME, "❤️")?.getSender()).toBe(ME);
        expect(myReaction(r, String(hi.event_id), ME, "👍")).toBeUndefined();
    });
});

describe("what Beeper adds to a message", () => {
    it("shows a call as a call, whatever words the bridge puts beside it", async () => {
        const call = (more: Json) => ({
            msgtype: "m.notice",
            body: "Incoming call",
            "com.beeper.action_message": { type: "call", ...more },
        });
        expect(await body(call({}))).toEqual({ kind: "call", video: false });
        expect(await body(call({ call_type: "video" }))).toEqual({ kind: "call", video: true });
        expect(await body({ ...call({}), "com.beeper.action_message": { type: "other" } })).toEqual({
            kind: "notice",
            text: "Incoming call",
        });
    });
    it("marks a disappearing message, with the time only when that is certain", async () => {
        const timed = (timer: Json) => only({ msgtype: "m.text", body: "x", "com.beeper.disappearing_timer": timer });
        const sent = await timed({ type: "after_send", timer: 1000 });
        expect(sent.disappears).toEqual({ at: sent.at + 1000 });
        expect((await timed({ type: "after_read", timer: 1000 })).disappears).toEqual({});
        expect(await timed({})).not.toHaveProperty("disappears");
    });
});

describe("the newest reaction", () => {
    const react = (sender: string, to: Json, key = "👍") =>
        raw("m.reaction", sender, relate("m.annotation", to.event_id, { key }));
    const words = async (...events: Json[]) => newestReaction(await room(events), ME)?.text;
    const [mine, theirs] = [text(ME, "Lunch?"), text(FRIEND, "Yes")];

    it("passes over a malformed reaction, which anyone can send", async () => {
        for (const key of [5, {}, ["x"]]) {
            const relation = { rel_type: "m.annotation", event_id: mine.event_id, key };
            const bad = raw("m.reaction", FRIEND, { "m.relates_to": relation });
            expect(await words(mine, react(FRIEND, mine), bad)).toBe("Dana reacted 👍 to “Lunch?”");
        }
    });
    it("counts when the person reacted, or someone reacted to them", async () => {
        expect(await words(mine, react(FRIEND, mine))).toBe("Dana reacted 👍 to “Lunch?”");
        expect(await words(theirs, react(ME, theirs))).toBe("You reacted 👍 to “Yes”");
        expect(await words(react(ME, theirs))).toBe("You reacted 👍");
    });
    it("leaves out reactions between others, and any that a newer message follows", async () => {
        expect(await words(theirs, react(STRANGER, theirs))).toBeUndefined();
        expect(await words(react(STRANGER, theirs))).toBeUndefined();
        expect(await words(mine, react(FRIEND, mine), text(FRIEND, "Later"))).toBeUndefined();
    });
});
