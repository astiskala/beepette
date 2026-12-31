// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation } from "../domain/inbox.ts";
import { inOrder } from "../domain/filter.ts";
import type { Message } from "../domain/types.ts";
import { discardDrafts, draftIds } from "./draftList.ts";
import { kept, restored, unfinished } from "./drafts.ts";
import { useUi, type Attached } from "./state.ts";

const ui = () => useUi.getState();
const convo = (id: string) => ({ id, name: id.toUpperCase(), chats: [{ id }] }) as unknown as Conversation;
const file = (id: string) => ({ id, url: `blob:${id}` }) as Attached;
const reply = { id: "$m", chatId: "a", body: { kind: "text", text: "" } } as Message;
const nothing = {
    drafts: {},
    draftedAt: {},
    people: {},
    replies: {},
    attached: {},
    routes: {},
    held: {},
    preferred: {},
    toast: undefined,
};
const type = (id: string, text: string, at: number) => {
    vi.setSystemTime(at);
    useUi.setState((s) => ({ drafts: { ...s.drafts, [id]: text } }));
};

beforeEach(() => {
    vi.useFakeTimers();
    useUi.setState(nothing);
});
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("when drafts were last changed", () => {
    it("shares the order across rows only while they read the same snapshot", () => {
        type("a", "One", 1000);
        const previous = ui();
        const ids = draftIds(previous);
        expect(draftIds(ui())).toBe(ids);
        type("b", "Two", 2000);
        expect(draftIds(ui())).toEqual(["b", "a"]);
        expect(draftIds(previous)).toEqual(["a"]);
    });
    it("follows typing and files, and goes with the draft", () => {
        type("a", "One", 1000);
        type("b", "Two", 2000);
        expect(draftIds(ui())).toEqual(["b", "a"]);
        vi.setSystemTime(3000);
        useUi.setState({ attached: { a: [file("x")] } });
        expect([ui().draftedAt, draftIds(ui())]).toEqual([{ a: 3000, b: 2000 }, ["a", "b"]]);
        type("a", "", 4000);
        expect(ui().draftedAt.a).toBe(4000);
        useUi.setState({ attached: {} });
        expect([ui().draftedAt, draftIds(ui())]).toEqual([{ b: 2000 }, ["b"]]);
    });
    it("comes back after a reload, and a draft from an earlier version has none", () => {
        type("a", "One", 1000);
        const saved = { ...kept(ui()), old: { text: "Before" } };
        expect(saved).toEqual({ a: { text: "One", at: 1000 }, old: { text: "Before" } });
        useUi.setState(nothing);
        vi.setSystemTime(9000);
        useUi.setState((s) => restored(saved, s));
        expect(ui().draftedAt).toEqual({ a: 1000 });
        expect(draftIds(ui())).toEqual(["a", "old"]);
        expect(kept(ui())).toEqual(saved);
    });
    it("orders the list, whatever is pinned, and puts a chat without a draft last", () => {
        const list = { pinned: [convo("a")], rest: [convo("open"), convo("b")] };
        expect(inOrder(list, ["b", "a"]).rest.map((c) => c.id)).toEqual(["b", "a", "open"]);
    });
});

describe("discarding drafts", () => {
    it("leaves other chats, picked networks and edits alone", () => {
        type("a", "One", 1000);
        type("b", "Two", 1000);
        const edits = { a: { message: reply, text: "Edit", people: [] } };
        useUi.setState({
            people: { a: [{ id: "@d", name: "Dana" }] },
            replies: { a: reply },
            held: { a: "x", b: "y" },
            routes: { a: "z" },
            preferred: { a: "p" },
            edits,
        });
        discardDrafts([convo("a")], "b");
        expect(ui()).toMatchObject({ landing: { id: "b" }, routes: { a: "z" }, preferred: { a: "p" }, edits });
        expect([ui().drafts, ui().people, ui().replies, ui().held, ui().draftedAt]).toEqual([
            { b: "Two" },
            {},
            {},
            { b: "y" },
            { b: 1000 },
        ]);
        expect(ui().toast?.text).toBe("Discarded the draft to A");
    });
    it("can be undone, with the files, where it would go and when it was written", () => {
        const revoke = vi.spyOn(URL, "revokeObjectURL");
        type("a", "One", 1000);
        useUi.setState({ replies: { a: reply }, held: { a: "x" }, attached: { a: [file("f")] } });
        const before = kept(ui());
        discardDrafts([convo("a")]);
        const undo = ui().toast?.undo;
        vi.setSystemTime(5000);
        useUi.setState({ toast: undefined });
        undo?.();
        vi.runAllTimers();
        expect(kept(ui())).toEqual(before);
        expect(ui().attached.a).toEqual([file("f")]);
        expect(revoke).not.toHaveBeenCalled();
    });
    it("keeps what was written since when it is undone", () => {
        type("a", "One", 1000);
        discardDrafts([convo("a")]);
        const undo = ui().toast?.undo;
        type("a", "Two", 2000);
        useUi.setState({ held: { a: "new" } });
        undo?.();
        expect([ui().drafts.a, ui().held.a]).toEqual(["One\nTwo", "new"]);
    });
    it("takes those in a chat's threads along, and brings them back", () => {
        type("a", "One", 1000);
        type("a/root", "In the thread", 2000);
        type("ab/root", "Elsewhere", 1000);
        const before = kept(ui());
        discardDrafts([convo("a")]);
        expect([ui().drafts, ui().toast?.text]).toEqual([{ "ab/root": "Elsewhere" }, "Discarded 2 drafts"]);
        ui().toast?.undo?.();
        expect(kept(ui())).toEqual(before);
        discardDrafts([convo("ab")]);
        expect(ui().toast?.text).toBe("Discarded the draft to AB");
    });
    it("frees the files once it can't be undone any more", () => {
        const revoke = vi.spyOn(URL, "revokeObjectURL");
        useUi.setState({ attached: { a: [file("f")], b: [file("g")] } });
        discardDrafts([convo("a"), convo("b")]);
        expect(ui().toast?.text).toBe("Discarded 2 drafts");
        vi.runAllTimers();
        expect(revoke).not.toHaveBeenCalled();
        useUi.setState({ toast: undefined });
        vi.runAllTimers();
        expect(revoke.mock.calls).toEqual([["blob:f"], ["blob:g"]]);
    });
});

describe("what only the page holds", () => {
    it("is every attached file and every edit that changed something", () => {
        const message = { body: { kind: "text", text: "On Friday" } } as Message;
        const data = new Blob(["boxes"]);
        const attached = [{ ...file("f"), info: { name: "list.txt" }, data } as Attached];
        const edit = (text: string) => ({ message, text, people: [] });
        expect(
            unfinished({
                attached: { a: attached },
                edits: { a: edit("On Friday"), b: edit("On Saturday"), c: edit(" ") },
            }),
        ).toEqual([
            { chatId: "a", text: "", file: { name: "list.txt", data } },
            { chatId: "b", text: "On Saturday" },
        ]);
    });
});
