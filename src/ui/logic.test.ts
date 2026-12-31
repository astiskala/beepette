// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildConversations, type Conversation } from "../domain/inbox.ts";
import type { Chat, Message } from "../domain/types.ts";
import type { Organise, Source } from "../source/source.ts";
import { archive, neighbour, open, openAt, togglePin, toggleUnread } from "./actions.ts";
import { Unseen } from "../source/source.ts";
import { addTo, attempt, merge, mergeActions, split, takeOut } from "./merging.ts";
import { clock, dayName, fileSize, listTime, minutes, reminderText } from "./format.ts";
import { kept, restored, watchDrafts } from "./drafts.ts";
import { memberName, routeName } from "./data.ts";
import { copyable, hasItems, infoLabel, needsStatus, react, reactFast, startEdit, startReply } from "./messageTools.ts";
import { omit, useUi } from "./state.ts";
import { addFiles, dropFile } from "./tray.ts";

const chat = (id: string, o: Partial<Chat> = {}): Chat => ({
    id,
    name: id,
    group: false,
    route: { state: "clear", accountId: "a" },
    participants: [],
    capabilities: {},
    archived: false,
    lowPriority: false,
    muted: false,
    unread: 0,
    markedUnread: false,
    mentions: 0,
    lastActivity: 1,
    preview: "",
    ...o,
});
const dir = { networks: new Map(), accounts: new Map([["a", { id: "a", networkId: "n", label: "A" }]]) };
const convo = (chats: Chat[], merged = false): Conversation => {
    const [only] = buildConversations(
        chats,
        merged ? [{ id: "m", name: "M", chatIds: chats.map((c) => c.id) }] : [],
        dir,
    );
    if (!only) throw new Error("no conversation");
    return only;
};
const message = (o: Partial<Message> = {}): Message => ({
    id: "1",
    chatId: "x",
    senderId: "me",
    senderName: "You",
    mine: true,
    at: 1,
    body: { kind: "text", text: "hi" },
    ...o,
});

let changes: [string, Organise][];
let refuse: string | undefined;
let allowed: "on" | "unverified";
const source = {
    snapshot: () => ({ changes: allowed }),
    organise: (id: string, change: Organise) => {
        changes.push([id, change]);
        return refuse === id ? Promise.reject(new Error("Try later.")) : Promise.resolve();
    },
    react: () => Promise.reject(new Error("Not here.")),
} as unknown as Source;
const blank = useUi.getState();
const ui = () => useUi.getState();

beforeEach(() => {
    changes = [];
    refuse = undefined;
    allowed = "on";
    useUi.setState(blank, true);
});
afterEach(() => vi.useRealTimers());

describe("changing a chat", () => {
    it("doesn't mark a chat as read when a search result opens it somewhere in its past", () => {
        openAt(convo([chat("x", { unread: 2 })]), { chatId: "x", id: "$1" });
        expect([changes, ui().selected, ui().target?.id]).toEqual([[], "x", "$1"]);
    });
    it("archives, points to the next chat without opening it, and can be undone", () => {
        useUi.setState({ selected: "x" });
        archive(source, convo([chat("x")]), "y");
        expect([changes, ui().selected, ui().landing]).toEqual([[["x", { archived: true }]], undefined, { id: "y" }]);
        ui().toast?.undo?.();
        expect([changes[1], ui().selected]).toEqual([["x", { archived: false }], "x"]);
    });
    it("unpins a chat it archives, and pins it again on undo", () => {
        archive(source, convo([chat("x", { pinOrder: 1 })]), undefined);
        ui().toast?.undo?.();
        expect(changes.map(([, c]) => c)).toEqual([
            { archived: true, pinned: false },
            { archived: false, pinned: true },
        ]);
    });
    it("marks as read what it archives only if the person wants that, and undoes it for the same chats", () => {
        const c = convo([chat("x", { unread: 2 }), chat("y"), chat("z", { markedUnread: true })], true);
        const reads = () => Object.fromEntries(changes.map(([id, what]) => [id, what.markedUnread]));
        archive(source, c, undefined);
        expect(reads()).toEqual({ x: undefined, y: undefined, z: undefined });
        changes = [];
        useUi.setState({ readOnArchive: true });
        archive(source, c, undefined);
        expect(reads()).toEqual({ x: false, y: undefined, z: false });
        changes = [];
        ui().toast?.undo?.();
        expect(reads()).toEqual({ x: true, y: undefined, z: true });
        changes = [];
        archive(source, convo([chat("x", { archived: true, unread: 1 })]), undefined);
        expect(changes).toEqual([["x", { archived: false }]]);
    });
    it("applies to every member of a merged chat, and says when one fails", async () => {
        refuse = "y";
        togglePin(source, convo([chat("x"), chat("y")], true));
        expect(
            changes
                .map(([id]) => id)
                .filter((id) => id !== "m")
                .sort(),
        ).toEqual(["x", "y"]);
        await vi.waitFor(() => expect(ui().toast?.text).toBe("Only a part of M was changed. Try later."));
        changes = [];
        refuse = undefined;
        ui().toast?.again?.();
        expect(changes).toEqual([["y", { pinned: true }]]);
    });
    it("offers no second try once the person has changed something else", async () => {
        refuse = "y";
        const c = convo([chat("x"), chat("y")], true);
        togglePin(source, c);
        await vi.waitFor(() => expect(ui().toast?.again).toBeDefined());
        refuse = undefined;
        toggleUnread(source, c);
        expect(ui().toast).toBeUndefined();
    });
    it("changes the pin of a merged chat itself too, since Beeper keeps one there, and nothing else of it", () => {
        archive(source, convo([chat("x", { pinOrder: 1 })], true), undefined);
        expect(changes).toEqual([
            ["x", { archived: true, pinned: false }],
            ["m", { pinned: false }],
        ]);
    });
    it("marks as read or unread, whichever it isn't", () => {
        toggleUnread(source, convo([chat("x", { unread: 2 })]));
        toggleUnread(source, convo([chat("x")]));
        expect(changes.map(([, c]) => c)).toEqual([{ markedUnread: false }, { markedUnread: true }]);
    });
    it("marks a chat read when it is opened, only if it is unread and changes are possible", () => {
        open(source, convo([chat("x")]));
        allowed = "unverified";
        open(source, convo([chat("y", { unread: 1 })]));
        expect([changes, ui().selected]).toEqual([[], "y"]);
        allowed = "on";
        open(source, convo([chat("y", { unread: 1 })]));
        expect(changes).toEqual([["y", { markedUnread: false }]]);
    });
    it("knows the row to show next", () => {
        const order = ["a", "b", "c"].map((id) => convo([chat(id)]));
        expect(["a", "c", "gone"].map((id) => neighbour(order, id))).toEqual(["b", "b", undefined]);
        expect(neighbour(order.slice(0, 1), "a")).toBeUndefined();
    });
});

const none = { drafts: {}, draftedAt: {}, people: {}, replies: {}, routes: {}, held: {}, preferred: {} };

describe("what stays on this device in plain text", () => {
    it("is only harmless preferences, never which chats someone writes to", async () => {
        localStorage.setItem("beepette-ui", JSON.stringify({ theme: "dark", routes: { "!m": "!a" }, selected: "!a" }));
        vi.resetModules();
        const fresh = (await import("./state.ts")).useUi;
        expect(fresh.getState()).toMatchObject({ theme: "dark", routes: {}, selected: undefined });
        fresh.setState({ routes: { "!m": "!b" } });
        expect(localStorage.getItem("beepette-ui")).not.toMatch(/routes|!/);
    });
    it("keeps a chosen route with the drafts instead", () => {
        const saved = kept({ ...none, routes: { m: "a" } });
        expect(saved).toEqual({ m: { text: "", route: "a" } });
        const now = { ...none, drafts: { m: "typed" } };
        expect(restored(saved, now)).toMatchObject({ drafts: { m: "typed" }, routes: { m: "a" } });
    });
});

describe("where a merged chat sends", () => {
    it("keeps the network with what is written there, and drops it with the words", () => {
        const saved = kept({ ...none, drafts: { m: "Half", n: " " }, held: { m: "a", n: "b" } });
        expect(saved).toEqual({ m: { text: "Half", route: "a" } });
        expect(restored(saved, none)).toMatchObject({ held: { m: "a" }, routes: {} });
    });
    it("a saved pick arriving late cannot redirect words already held on another network", () => {
        const saved = kept({ ...none, routes: { m: "a" } });
        const writing = { ...none, drafts: { m: "New" }, held: { m: "b" } };
        expect(kept(restored(saved, writing))).toEqual({ m: { text: "New", route: "b" } });
    });
    it("keeps the default, whatever else was started", () => {
        const saved = kept({ ...none, preferred: { m: "a" } });
        expect(saved).toEqual({ m: { text: "", preferred: "a" } });
        expect(restored(saved, { ...none, drafts: { m: "New" } }).preferred).toEqual({ m: "a" });
    });
});

describe("working with a message", () => {
    it("keeps replies and edits with their own conversation, and edits with their markers", () => {
        startReply("m", message());
        startEdit("m", message({ body: { kind: "text", text: "hi", rich: [{ tag: "b", children: ["hi"] }] } }));
        startEdit("n", message({ body: { kind: "deleted" } }));
        expect([ui().replies.m?.id, ui().edits.m?.text, ui().edits.n]).toEqual(["1", "**hi**", undefined]);
    });
    it("says why a reaction didn't work", async () => {
        react(source, message(), "👍", true);
        await vi.waitFor(() => expect(ui().toast?.text).toBe("Couldn't add 👍. Not here."));
    });
    it("copies words, captions and nothing else", () => {
        const photo = message({ body: { kind: "image", name: "a", mime: "image/png", caption: "us" } });
        const gone = message({ body: { kind: "deleted" } });
        expect([message(), photo, gone].map(copyable)).toEqual(["hi", "us", undefined]);
    });

    it("has a menu for what there is to copy, open or explain", () => {
        const no = { reply: false, thread: false, react: false, edit: false, remove: false, vote: false };
        const call = message({ body: { kind: "call", video: false } });
        expect(hasItems(message(), no, false)).toBe(true);
        expect(hasItems(call, no, false)).toBe(false);
        expect(hasItems(call, no, true)).toBe(true);
        expect(infoLabel(call)).toBeUndefined();
        for (const m of [
            message({ body: { kind: "deleted" } }),
            message({ body: { kind: "locked", reason: "No key" } }),
            message({ mine: true, delivery: "sent" }),
        ]) {
            expect([hasItems(m, no, false), infoLabel(m)]).toEqual([true, "About this message"]);
        }
    });
});

describe("reacting with a double click", () => {
    const sent: [string, boolean][] = [];
    const reacting = {
        react: (_chat: string, _id: string, key: string, on: boolean) => {
            sent.push([key, on]);
            return Promise.resolve();
        },
    } as unknown as Source;
    const after = (m: Partial<Message>, reactions?: string[], can = true) => {
        sent.length = 0;
        reactFast(reacting, message(m), can, chat("x", { capabilities: reactions ? { reactions } : {} }));
        return [...sent];
    };
    const mine = (key: string) => ({ reactions: [{ key, label: key, count: 1, mine: true }] });

    it("does nothing unless the person chose a reaction and the chat takes any", () => {
        expect(after({})).toEqual([]);
        useUi.setState({ doubleClick: "❤️" });
        expect(after({}, undefined, false)).toEqual([]);
        expect(after({})).toEqual([["❤️", true]]);
    });
    it("takes back the same reaction, however another app wrote it", () => {
        useUi.setState({ doubleClick: "❤️" });
        expect(after(mine("❤"))).toEqual([["❤", false]]);
        expect(after(mine("👍"))).toEqual([["❤️", true]]);
    });
    it("uses the person's skin tone where the network takes it, and says when it takes neither", () => {
        useUi.setState({ doubleClick: "👍", skinTone: "🏽" });
        expect(after({})).toEqual([["👍🏽", true]]);
        expect(after({}, ["👍"])).toEqual([["👍", true]]);
        expect(after({}, ["❤️"])).toEqual([]);
        expect(ui().toast?.text).toContain("doesn't accept 👍");
    });
});

describe("files waiting to be sent", () => {
    it("finishing an attachment does not move focus into a different composer", async () => {
        const composer = document.createElement("textarea");
        composer.id = "composer";
        document.body.append(composer);
        try {
            ui().set({ selected: "m" });
            const loading = addFiles("m", [new File(["a"], "a.txt")]);
            expect(document.activeElement).toBe(composer);
            composer.blur();
            ui().set({ selected: "other" });
            await loading;
            expect(document.activeElement).not.toBe(composer);
            for (const file of ui().attached.m ?? []) dropFile("m", file);
        } finally {
            composer.remove();
        }
    });
    it("keeps them with their conversation, and lets go of a removed one", async () => {
        const freed = vi.spyOn(URL, "revokeObjectURL");
        await addFiles("m", [new File(["a"], "a.txt", { type: "text/plain" }), new File(["b"], "b")]);
        const files = ui().attached.m ?? [];
        expect(files.map((f) => [f.info.name, f.info.kind, f.info.mime, f.info.bytes])).toEqual([
            ["a.txt", "file", "text/plain", 1],
            ["b", "file", "application/octet-stream", 1],
        ]);
        expect(ui().reading.m).toBe(0);
        for (const f of files) dropFile("m", f);
        expect([ui().attached, freed.mock.calls.length]).toEqual([{}, 2]);
    });
    it("keeps the files it could read when one can't be", async () => {
        const folder = new File([], "photo.jpg", { type: "image/jpeg" });
        folder.slice = () => Object.assign(new Blob(), { arrayBuffer: () => Promise.reject(new Error("a folder")) });
        await addFiles("m", [folder, new File(["b"], "b")]);
        expect(ui().attached.m).toHaveLength(1);
        expect(ui().toast?.text).toContain("couldn't be read");
    });
    it("removes one entry without touching the rest", () => expect(omit({ a: 1, b: 2 }, "a")).toEqual({ b: 2 }));
});

describe("times and sizes", () => {
    it("names days by the calendar, not by 24 hours", () => {
        vi.useFakeTimers({ now: new Date(2026, 2, 10, 0, 30) });
        const at = (day: number, hour: number) => new Date(2026, 2, day, hour).getTime();
        expect([dayName(at(10, 0)), dayName(at(9, 23)), dayName(at(1, 9))]).toEqual([
            "Today",
            "Yesterday",
            expect.stringContaining("2026"),
        ]);
        expect(listTime(at(10, 0))).toBe(clock(at(10, 0)));
        expect(listTime(at(9, 23))).not.toBe(clock(at(9, 23)));
        expect(listTime(at(1, 9))).toMatch(/1/);
        expect(listTime(0)).toBe("");
    });
    it("rounds without showing 0 KB, 1000 KB or 0:60", () => {
        expect([0, 1500, 999_600, 2_500_000].map(fileSize)).toEqual(["1 KB", "2 KB", "1.0 MB", "2.5 MB"]);
        expect([0, 59.6, 61, 3600].map(minutes)).toEqual(["0:00", "1:00", "1:01", "60:00"]);
    });
});

describe("merging from the interface", () => {
    let calls: unknown[][];
    let fails: boolean;
    const answer = <T>(value: T, ...call: unknown[]) => {
        calls.push(call);
        return fails ? Promise.reject(new Error("Try later.")) : Promise.resolve(value);
    };
    const merging = {
        snapshot: () => ({ changes: "on", chats: [], merged: [] }),
        merge: (name: string, ids: string[]) => answer("new", "merge", name, ids),
        regroup: (id: string, chatId: string, inside: boolean) =>
            answer(() => answer(undefined, "undo", chatId), "regroup", id, chatId, inside),
        split: (id: string) => answer(() => answer("again", "undo split"), "split", id),
        organise: (id: string, change: Organise) => answer(undefined, "organise", id, change),
    } as unknown as Source;
    const settled = () => new Promise((r) => setTimeout(r));
    beforeEach(() => {
        calls = [];
        fails = false;
    });

    it("opens the merged chat, keeps a pin, and splits it again on undo", async () => {
        await merge(merging, "Dana", [convo([chat("x", { pinOrder: 1 })]), convo([chat("y")])]);
        expect(calls).toEqual([
            ["merge", "Dana", ["x", "y"]],
            ["organise", "new", { pinned: true }],
        ]);
        expect([ui().selected, ui().toast?.text]).toEqual(["new", "Merged 2 chats into Dana"]);
        ui().toast?.undo?.();
        await settled();
        expect(calls.at(-1)).toEqual(["split", "new"]);
        expect(ui().selected).toBe("x");
    });
    it("splits, and gives a merge that is brought back its send route again", async () => {
        const c = convo([chat("x"), chat("y")], true);
        ui().set({ selected: "m", routes: { m: "y" } });
        await split(merging, c);
        expect([ui().selected, ui().toast?.text]).toEqual(["x", "Split M into separate chats"]);
        ui().toast?.undo?.();
        await settled();
        expect([ui().selected, ui().routes.again]).toEqual(["again", "y"]);
    });
    it("adds and takes out chats, and undoes them last first", async () => {
        const c = convo([chat("x"), chat("y")], true);
        await addTo(merging, c, [convo([chat("a")]), convo([chat("b")])]);
        ui().toast?.undo?.();
        await settled();
        expect(calls.filter(([what]) => what === "undo")).toEqual([
            ["undo", "b"],
            ["undo", "a"],
        ]);
        await takeOut(merging, c, chat("x"));
        expect(calls.at(-1)).toEqual(["regroup", "m", "x", false]);
        expect(ui().toast?.text).toBe("Took x out of M");
    });
    it("can still take back the chats it added when a later one fails", async () => {
        let left = 1;
        const regroup = (id: string, chatId: string, inside: boolean) =>
            left-- > 0 ? merging.regroup(id, chatId, inside) : Promise.reject(new Error("Try later."));
        const c = convo([chat("x"), chat("y")], true);
        await addTo({ ...merging, regroup }, c, [convo([chat("a")]), convo([chat("b")])]);
        expect(ui().toast?.text).toBe("Added only 1 of 2 chats to M. Try later.");
        ui().toast?.undo?.();
        await settled();
        expect(calls.at(-1)).toEqual(["undo", "a"]);
    });
    it("never says that a change is done, or that it failed, when Beeper took it but it doesn't show yet", async () => {
        const c = convo([chat("x"), chat("y")], true);
        const unseen = { ...merging, split: () => Promise.reject(new Unseen()) };
        attempt(c, split(unseen, c));
        await settled();
        expect(ui().toast?.text).toMatch(/^Beeper saved this change/);
    });
    it("says when an undo fails", async () => {
        await split(merging, convo([chat("x"), chat("y")], true));
        fails = true;
        ui().toast?.undo?.();
        await settled();
        expect(ui().toast?.text).toBe("Couldn't undo that. Try later.");
    });
    it("offers only what fits the chat", () => {
        const labels = (c: Conversation) => mergeActions(merging, c).map((a) => a.label);
        const merged = convo([chat("x"), chat("y")], true);
        expect(labels(convo([chat("x")]))).toEqual(["Merge with another chat"]);
        expect(labels(convo([chat("x", { group: true })]))).toEqual([]);
        expect(labels(merged)).toEqual(["Add a chat", "Split into separate chats"]);
        expect(labels({ ...merged, fixed: true })).toEqual([]);
    });
});

it("says when a reminder is due", () => {
    const now = Date.now();
    expect(reminderText(now + 60_000)).toMatch(/^Reminder \D*\d/);
    expect(reminderText(now)).toMatch(/^Reminder due since /);
});

it("tells two members of a merged chat apart when they share an account", () => {
    const networks = new Map([["n", { id: "n", name: "WhatsApp", short: "Wa", hue: 1 }]]);
    const names = (c: Conversation) => c.chats.map((x) => memberName(x, c, { ...dir, networks }));
    expect(names(convo([chat("Dana"), chat("Dana (work)")], true)).sort()).toEqual([
        "WhatsApp, Dana",
        "WhatsApp, Dana (work)",
    ]);
    expect(names(convo([chat("Dana")]))).toEqual(["WhatsApp"]);
});
it("says when each was last used, when two members of a merged chat have the same name and network", () => {
    const networks = new Map([["n", { id: "n", name: "Google Messages", short: "GM", hue: 1 }]]);
    const at = (month: number) => new Date(2021, month, 5, 12).getTime();
    const twins = [chat("a", { name: "Dana", lastActivity: at(2) }), chat("b", { name: "Dana", lastActivity: at(7) })];
    const c = convo([...twins, chat("Sam")], true);
    const names = c.chats.map((x) => routeName(x, c, { ...dir, networks }));
    expect(new Set(names).size).toBe(3);
    expect(names.filter((n) => /^Google Messages, Dana, last used .+$/.test(n))).toHaveLength(2);
    expect(names).toContain("Google Messages, Sam");
    const unused = convo([chat("a", { name: "Dana", lastActivity: 0 }), twins[1]!], true);
    expect(routeName(unused.chats.at(-1)!, unused, { ...dir, networks })).toBe("Google Messages, Dana, not used yet");
});
it("always says when a message's new version can't be read", () => {
    expect([message(), message({ outdated: true })].map((m) => needsStatus(m, false))).toEqual([false, true]);
});

describe("keeping drafts", () => {
    const reply = { id: "$m", chatId: "a" } as Message;
    const dana = { id: "@d", name: "Dana" };
    it("saves what was typed, who was picked and what is answered, but no empty ones", () => {
        const now = {
            ...none,
            drafts: { a: "Hi @Dana", b: " " },
            people: { a: [dana], b: [dana] },
            replies: { c: reply },
        };
        const saved = kept(now);
        const bare = { ...reply, body: { kind: "text", text: "" } };
        expect(saved).toEqual({ a: { text: "Hi @Dana", people: [dana] }, c: { text: "", reply: bare } });
        expect(restored(saved, none)).toEqual({
            ...none,
            drafts: { a: "Hi @Dana" },
            people: { a: [dana] },
            replies: { c: bare },
        });
    });
    it("saves no words of the message that is being answered, which may be deleted while its chat is closed", () => {
        const secret = { ...reply, body: { kind: "text", text: "12" } } as Message;
        const saved = { a: { text: "Ok", reply: secret } };
        for (const { reply: copy } of [
            kept({ ...none, replies: { a: secret } }).a!,
            { reply: restored(saved, none).replies.a },
        ]) {
            expect(copy).toMatchObject({ id: "$m", body: { kind: "text", text: "" } });
        }
    });
    it("doesn't save what the answered message quotes, which may be from one that disappears", () => {
        const quoting = { ...reply, replyTo: { id: "$s", senderName: "Dana", text: "12" } };
        expect(kept({ ...none, replies: { a: quoting } }).a?.reply).not.toHaveProperty("replyTo");
    });
    it("saves nothing else the answered message shows, and cleans up what an earlier version saved", () => {
        const full: Message = {
            ...message(),
            links: [{ href: "https://a.example", title: "12" }],
            reactions: [{ key: "👍", label: "👍", count: 1, mine: false, by: ["Dana"] }],
            seen: ["Dana"],
        };
        const bare = { ...message(), body: { kind: "text", text: "" } };
        expect(kept({ ...none, replies: { a: full } }).a?.reply).toEqual(bare);
        expect(kept(restored({ a: { text: "", reply: full } }, none)).a?.reply).toEqual(bare);
    });
    it("merges edits made while saved drafts are unavailable before writing", async () => {
        vi.useFakeTimers();
        const drafts = vi
            .fn()
            .mockRejectedValueOnce(new Error("offline"))
            .mockResolvedValue({ a: { text: "old" } });
        const saveDrafts = vi.fn();
        const stop = watchDrafts({ drafts, saveDrafts });
        await vi.advanceTimersByTimeAsync(0);
        useUi.setState({ drafts: { b: "new" } });
        expect(saveDrafts).not.toHaveBeenCalled();
        expect(ui().toast).toBeDefined();
        await vi.advanceTimersByTimeAsync(2000);
        expect(saveDrafts).toHaveBeenCalledWith({ a: { text: "old" }, b: { text: "new", at: ui().draftedAt.b } });
        expect(ui().toast).toBeUndefined();
        stop();
    });
    it("never replaces what the person started meanwhile", () => {
        const now = { ...none, drafts: { a: "New" } };
        expect(restored({ a: { text: "Old", people: [dana], reply } }, now)).toEqual(now);
    });
});
