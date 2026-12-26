// @vitest-environment happy-dom
import { beforeEach, expect, it } from "vitest";
import { buildConversations, type Conversation } from "../domain/inbox.ts";
import type { Chat, MergedChat } from "../domain/types.ts";
import type { Source } from "../source/source.ts";
import { merge, split } from "./merging.ts";
import { useUi } from "./state.ts";

const dir = { networks: new Map(), accounts: new Map() };
let chats: Chat[];
let merged: MergedChat[];
let arranged: string[][];
let refuses: boolean;

const chat = (id: string, pinOrder?: number) =>
    ({
        id,
        name: id,
        participants: [],
        route: { state: "unknown" },
        lastActivity: 1,
        ...(pinOrder ? { pinOrder } : {}),
    }) as unknown as Chat;
const listed = () => buildConversations(chats, merged, dir);
const find = (id: string): Conversation => {
    const c = listed().find((x) => x.id === id);
    if (!c) throw new Error("no conversation");
    return c;
};
/** Like Beeper, puts the pin of a chat with a new id last. */
const pinLast = (ids: string[]) => {
    chats = chats.map((c) => (ids.includes(c.id) && c.pinOrder ? { ...c, pinOrder: 99 } : c));
};
const make = (id: string, name: string, chatIds: string[]) => {
    merged = [...merged, { id, name, chatIds }];
    pinLast(chatIds);
    return Promise.resolve(id);
};
const source = {
    snapshot: () => ({ changes: "on", networks: [], accounts: [], chats, merged }),
    merge: (name: string, ids: string[]) => make("new", name, ids),
    split: (id: string) => {
        const old = merged.find((m) => m.id === id);
        merged = merged.filter((m) => m.id !== id);
        pinLast(old?.chatIds ?? []);
        return Promise.resolve(() => make("again", "M", old?.chatIds ?? []));
    },
    organise: () => Promise.resolve(),
    arrangePins: (ids: string[]) => {
        arranged.push(ids);
        return refuses ? Promise.reject(new Error("Try later.")) : Promise.resolve();
    },
} as unknown as Source;
const undo = async () => {
    useUi.getState().toast?.undo?.();
    await new Promise((r) => setTimeout(r));
};

beforeEach(() => {
    chats = [chat("a", 1), chat("b", 2), chat("c", 3), chat("d")];
    merged = [];
    arranged = [];
    refuses = false;
    useUi.setState({ toast: undefined });
});

it("gives a merged chat the first place that its chats had among the pins", async () => {
    await merge(source, "M", [find("d"), find("c"), find("a")]);
    expect(arranged).toEqual([["new", "b"]]);
});
it("keeps a merged chat's place among the pins when it is split, and when that is undone", async () => {
    merged = [{ id: "m", name: "M", chatIds: ["a", "d"] }];
    await split(source, find("m"));
    expect(arranged).toEqual([["a", "b", "c"]]);
    await undo();
    expect(arranged.at(-1)).toEqual(["again", "b", "c"]);
});
it("leaves the order alone when no pin is involved", async () => {
    chats = [...chats, chat("e")];
    await merge(source, "M", [find("d"), find("e")]);
    expect(arranged).toEqual([]);
});
it("still says that the chats are merged when only the place couldn't be kept", async () => {
    refuses = true;
    await merge(source, "M", [find("a"), find("d")]);
    expect(useUi.getState().toast?.text).toBe("Merged 2 chats into M");
});
