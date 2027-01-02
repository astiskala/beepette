import { expect, it, vi } from "vitest";
import type { Chat, MergedChat, Message, Progress } from "../domain/types.ts";
import type { Source } from "../source/source.ts";
import { StartingSource, withoutExpired } from "./saved.ts";

const status = { kind: "live", text: "Up to date" } as const;
const snapshot = { networks: [], accounts: [], chats: [], merged: [], changes: "on", status } as const;
const message = {} as Message;

it("shows saved chats, and accepts nothing until the live source is there", async () => {
    const listed = { id: "a" } as Chat;
    const source = new StartingSource({
        snapshot: { ...snapshot, chats: [listed], networks: [], accounts: [], merged: [] },
        latest: {},
    });
    expect(source.snapshot()).toMatchObject({ chats: [listed], changes: "starting", status: { kind: "connecting" } });
    expect(source.page("a")).toMatchObject({ messages: [], loading: true });
    await source.loadOlder("a");
    for (const ask of [
        () => source.organise("a", {}),
        () => source.react("a", "m", "x", true),
        () => source.remove("a", "m"),
        () => source.load(message, "file"),
        () => source.merge("", []),
        () => source.regroup("m", "a", true),
        () => source.split("m"),
    ]) {
        await expect(ask()).rejects.toThrow("Still connecting");
    }
    // Losing a message without a word is worse than an error.
    expect(() => source.send("a", { text: "hi" })).toThrow("Still connecting");
});

it("tells an account whose chats were never here from one that has none", () => {
    expect(new StartingSource(undefined).snapshot().first).toBe(true);
    const none = { ...snapshot, networks: [], accounts: [], chats: [], merged: [] };
    expect(new StartingSource({ snapshot: none, latest: {} }).snapshot().first).toBeUndefined();
});

it("forgets who read a message that has disappeared", () => {
    const progress: Progress = { id: "$1", delivery: "sent", seen: ["Dana"] };
    const chat = { id: "a", preview: "You: hi", progress } as Chat;
    const saved = { ...snapshot, networks: [], accounts: [], chats: [chat], merged: [] };
    const latest = { id: "$1", at: 1, mine: true, preview: "You: hi", progress: { ...progress, seen: ["Dana"] } };
    const kept = withoutExpired({ snapshot: saved, latest: { a: { ...latest, until: 5 } } }, 6);
    expect(kept.snapshot.chats).toEqual([{ id: "a", preview: "Disappearing message" }]);
    expect(kept.latest.a?.progress).toBeNull();
});

it("doesn't keep a chat away whose snooze ended while the app was closed", () => {
    const ended = { id: "a", snoozedUntil: Date.now() - 1 } as Chat;
    const still = { id: "b", snoozedUntil: Date.now() + 60_000 } as Chat;
    const saved = {
        ...snapshot,
        networks: [],
        accounts: [],
        chats: [ended, still],
        merged: [{ ...ended, chatIds: [] } as MergedChat],
    };
    const now = new StartingSource({ snapshot: saved, latest: {} }).snapshot();
    expect(now.chats).toEqual([{ id: "a" }, still]);
    expect(now.merged).toEqual([{ id: "a", chatIds: [] }]);
});

it("hands everything to the live source, and stops offering changes if that fails", () => {
    const live = {
        subscribe: vi.fn(),
        snapshot: () => snapshot,
        page: vi.fn(),
        loadOlder: vi.fn(() => Promise.resolve()),
        organise: vi.fn(() => Promise.resolve()),
        send: vi.fn(),
        retry: vi.fn(),
        discard: vi.fn(),
        react: vi.fn(() => Promise.resolve()),
        remove: vi.fn(() => Promise.resolve()),
        load: vi.fn(() => Promise.resolve()),
        merge: vi.fn(() => Promise.resolve()),
        regroup: vi.fn(() => Promise.resolve()),
        split: vi.fn(() => Promise.resolve()),
        editGroup: vi.fn(() => Promise.resolve()),
        setMember: vi.fn(() => Promise.resolve()),
        deleteChat: vi.fn(() => Promise.resolve()),
        arrangePins: vi.fn(() => Promise.resolve()),
    };
    const source = new StartingSource(undefined);
    const heard = vi.fn();
    const stop = source.subscribe(heard);
    source.connect(live as unknown as Source);
    expect(source.snapshot()).toBe(snapshot);
    const calls = {
        page: ["a"],
        loadOlder: ["a"],
        organise: ["a", { pinned: true }],
        send: ["a", { text: "hi" }],
        retry: ["a", "q"],
        discard: ["a", "q"],
        react: ["a", "m", "x", true],
        remove: ["a", "m"],
        load: [message, "file"],
        merge: ["Dana", ["a", "b"]],
        regroup: ["m", "a", true],
        split: ["m"],
        editGroup: ["a", { name: "Club" }],
        setMember: ["a", "p", true],
        deleteChat: ["a"],
        arrangePins: [["b", "a"]],
    } as const;
    for (const [name, args] of Object.entries(calls) as unknown as [keyof typeof calls, unknown[]][]) {
        (source[name] as (...a: unknown[]) => unknown)(...args);
        expect(live[name]).toHaveBeenCalledWith(...args);
    }
    source.fail("Couldn't start");
    expect(source.snapshot()).toMatchObject({
        changes: "starting",
        status: { kind: "offline", text: "Couldn't start" },
    });
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
    source.fail("again");
    expect(heard).toHaveBeenCalledTimes(2);
});
