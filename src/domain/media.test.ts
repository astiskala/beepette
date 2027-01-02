import { expect, test } from "vitest";
import { allowedFor, fitFile, limitsOf, whyNoEdit } from "./allowed.ts";
import type { Capabilities, Chat, Media, Message, Poll } from "./types.ts";

const can: Capabilities = {
    reply: true,
    react: true,
    edit: true,
    editSeconds: 900,
    delete: true,
    files: {
        image: { types: ["image/jpeg"], caption: true, maxBytes: 5 * 1_048_576 },
        voice: { types: ["audio/ogg; codecs=opus"], caption: false, maxSeconds: 60 },
        file: { types: ["application/*", "image/*"], caption: false },
    },
};
const file = (kind: Media["kind"], mime: string, extra = {}): Media => ({ kind, mime, name: "x", ...extra });
const kindOf = (f: Media) => {
    const fit = fitFile(f, can, "WhatsApp");
    return fit.ok ? fit.kind : fit.reason;
};

test("sends a file the way the network takes it, or says why not", () => {
    expect(kindOf(file("image", "image/jpeg", { bytes: 10 }))).toBe("image");
    expect(kindOf(file("image", "image/gif"))).toBe("file");
    expect(kindOf(file("video", "video/mp4"))).toBe("WhatsApp doesn't accept this type of file.");
    expect(kindOf(file("voice", "audio/ogg; codecs=opus", { seconds: 30 }))).toBe("voice");
    expect(kindOf(file("voice", "audio/ogg; codecs=opus", { seconds: 90 }))).toBe(
        "WhatsApp accepts recordings up to 60 seconds.",
    );
    expect(fitFile(file("file", "application/pdf"), {}, "LinkedIn").ok).toBe(false);
});

test("sends a GIF by the network's rule for GIFs, and a loop as an ordinary video where that is all it takes", () => {
    const mp4 = { types: ["video/mp4"], caption: true };
    const loop = file("video", "video/mp4", { loops: true });
    const picture = file("image", "image/gif");
    const fit = (f: Media, files: Capabilities["files"]) => {
        const found = fitFile(f, { files: files ?? {} }, "WhatsApp");
        return found.ok ? [found.kind, found.loops, found.rule.caption] : undefined;
    };
    expect(fit(loop, { gif: mp4, video: { ...mp4, caption: false } })).toEqual(["video", true, true]);
    expect(fit(loop, { gif: { types: ["image/gif"], caption: true }, video: mp4 })).toEqual(["video", false, true]);
    expect(fit(file("video", "video/mp4"), { gif: mp4 })).toBeUndefined();
    const plain = { types: ["image/*"], caption: true };
    expect(fit(picture, { gif: { types: ["image/gif"], caption: false }, image: plain })).toEqual([
        "image",
        false,
        false,
    ]);
    expect(fit(picture, { gif: mp4, image: plain })).toEqual(["image", false, true]);
});

test("offers only what the network allows, for as long as it allows it", () => {
    const chat = { capabilities: can, route: { state: "clear", accountId: "a" } } as Chat;
    const m: Message = {
        id: "1",
        chatId: "a",
        senderId: "me",
        senderName: "You",
        mine: true,
        at: 0,
        body: { kind: "text", text: "hi" },
    };
    const all = { reply: true, thread: false, react: true, edit: true, remove: true, vote: false };
    const none = { reply: false, thread: false, react: false, edit: false, remove: false, vote: false };
    expect(allowedFor(m, chat, true, 1000)).toEqual(all);
    expect(allowedFor(m, { ...chat, route: { state: "unknown" } }, true, 1000)).toEqual(none);
    expect(allowedFor(m, chat, true, 900_000)).toEqual({ ...all, edit: false });
    expect(allowedFor({ ...m, mine: false }, chat, true, 0)).toEqual({ ...all, edit: false, remove: false });
    expect(allowedFor(m, chat, false, 0)).toEqual(none);
    const threads = { ...chat, capabilities: { ...can, thread: true as const } };
    expect(allowedFor(m, threads, true, 1000)).toEqual({ ...all, thread: true });
    expect(allowedFor({ ...m, delivery: "failed" }, threads, true, 1000).thread).toBe(false);
    expect(allowedFor({ ...m, body: { kind: "deleted" } }, threads, true, 0)).toEqual(none);
    expect(allowedFor({ ...m, queuedId: "q" }, chat, true, 0)).toEqual(none);
    expect(allowedFor({ ...m, body: { kind: "deleted" } }, chat, true, 0)).toEqual(none);
});

test("lets the person vote where the network has polls, until the poll ends", () => {
    const poll = { kind: "poll", question: "Which day?", options: [], most: 1, voters: 0 } satisfies Poll;
    const m = { mine: false, at: 0, body: poll } as unknown as Message;
    const chat = { route: { state: "clear", accountId: "a" }, capabilities: { polls: {} } } as unknown as Chat;
    const vote = (body: object = {}, c: object = {}) =>
        allowedFor({ ...m, body: { ...poll, ...body } }, { ...chat, ...c }, true, 0).vote;
    expect([vote(), vote({ ended: true }), vote({}, { capabilities: {} })]).toEqual([true, false, false]);
});

test("says why a message can't be edited", () => {
    const m = { mine: true, at: 0, body: { kind: "text", text: "hi" } } as unknown as Message;
    const why = (capabilities: object, more: object = {}) =>
        whyNoEdit({ ...m, ...more }, { route: { state: "clear" }, capabilities } as unknown as Chat, "WhatsApp");
    expect(why({})).toBe("WhatsApp doesn't allow editing");
    expect(why({ edit: true, editSeconds: 900 })).toBe("WhatsApp allows edits for 15 minutes");
    expect(why({ edit: true, editSeconds: 172_800 })).toBe("WhatsApp allows edits for 2 days");
    expect([why({}, { mine: false }), why({}, { queuedId: "q" }), why({}, { delivery: "failed" })]).toEqual([
        undefined,
        undefined,
        undefined,
    ]);
});

test("says only what a network lacks or limits", () => {
    const { polls, ...most } = { reply: true, react: true, edit: true, delete: true, files: {}, polls: {} };
    expect(limitsOf({ ...most, polls })).toBe("");
    expect(limitsOf({ ...most, editSeconds: 900 })).toBe("Not available here: polls. You can edit for 15 minutes.");
    expect(limitsOf({})).toBe("Not available here: replies, reactions, edits, deleting for everyone, files and polls.");
});

test("sends a sticker as one where the network takes stickers, and else as a picture or a file", () => {
    const rule = { types: ["image/webp"], caption: false };
    const kind = (files: Capabilities["files"]) => {
        const fit = fitFile(
            { kind: "sticker", name: "cat", mime: "image/webp" },
            { reply: false, react: false, edit: false, delete: false, ...(files ? { files } : {}) },
            "Signal",
        );
        return fit.ok ? fit.kind : undefined;
    };
    expect(kind({ sticker: rule, image: rule, file: rule })).toBe("sticker");
    expect(kind({ image: rule, file: rule })).toBe("image");
    expect(kind({ file: rule })).toBe("file");
    expect(kind({ sticker: { ...rule, types: ["image/png"] } })).toBeUndefined();
});
