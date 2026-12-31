// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import type { Conversation } from "../domain/inbox.ts";
import type { Message } from "../domain/types.ts";
import { followChats } from "./draftMoves.ts";
import { useUi, type Attached } from "./state.ts";

const ui = () => useUi.getState();
const single = (id: string) => ({ id, name: id, merged: false, chats: [{ id }] }) as unknown as Conversation;
const joined = (id: string, ...chats: string[]) =>
    ({ id, name: id, merged: true, chats: chats.map((x) => ({ id: x })) }) as unknown as Conversation;
const file = (id: string) => ({ id, url: `blob:${id}` }) as Attached;
const message = (id: string, chatId: string) => ({ id, chatId, body: { kind: "text", text: "" } }) as Message;

beforeEach(() => {
    useUi.setState({
        drafts: {},
        draftedAt: {},
        people: {},
        replies: {},
        attached: {},
        edits: {},
        routes: {},
        held: {},
        preferred: {},
    });
});

describe("a draft whose chat is merged", () => {
    it("moves to the merged chat with its files, and still goes to the chat it was written for", () => {
        const people = [{ id: "@d", name: "Dana" }];
        const reply = message("$1", "a");
        useUi.setState({ drafts: { a: "Hello" }, people: { a: people }, replies: { a: reply } });
        useUi.setState({ attached: { a: [file("x")] }, draftedAt: { a: 5 } });
        followChats([joined("m", "a", "b")]);
        const { drafts, draftedAt, replies, attached, held } = ui();
        expect({ drafts, draftedAt, replies, attached, held, people: ui().people }).toEqual({
            drafts: { m: "Hello" },
            draftedAt: { m: 5 },
            people: { m: people },
            replies: { m: reply },
            attached: { m: [file("x")] },
            held: { m: "a" },
        });
    });
    it("goes below what is written there, which keeps its own network", () => {
        useUi.setState({ drafts: { m: "First", a: "Second" }, held: { m: "b" } });
        followChats([joined("m", "a", "b")]);
        expect([ui().drafts, ui().held]).toEqual([{ m: "First\nSecond" }, { m: "b" }]);
    });
    it("doesn't let the message it answers move what is written there", () => {
        useUi.setState({ drafts: { m: "First", a: "Second" }, held: { m: "b" }, replies: { a: message("$1", "a") } });
        followChats([joined("m", "a", "b")]);
        expect([ui().replies, ui().held]).toEqual([{}, { m: "b" }]);
    });
    it("leaves a picked network and an edit there alone", () => {
        const [mine, theirs] = ["$1", "$2"].map((id) => ({ message: message(id, "a"), text: id, people: [] }));
        if (!mine || !theirs) throw new Error("no edits");
        useUi.setState({ drafts: { a: "Hi" }, routes: { m: "b" }, edits: { m: mine, a: theirs } });
        followChats([joined("m", "a", "b")]);
        expect([ui().routes, ui().held, ui().edits]).toEqual([{ m: "b" }, { m: "a" }, { m: mine, a: theirs }]);
    });
});

describe("a draft whose merged chat is split", () => {
    it("moves to the chat it would have gone to, and back when that is undone", () => {
        useUi.setState({ drafts: { m: "Hello" }, held: { m: "b" } });
        followChats([single("a"), single("b")]);
        expect([ui().drafts, ui().held]).toEqual([{ b: "Hello" }, {}]);
        followChats([joined("again", "a", "b")]);
        expect([ui().drafts, ui().held]).toEqual([{ again: "Hello" }, { again: "b" }]);
    });
    it("follows the message that it answers, or that is being changed", () => {
        const edit = { message: message("$2", "a"), text: "New", people: [] };
        useUi.setState({ drafts: { m: "Hello" }, replies: { m: message("$1", "b") }, held: { m: "a" } });
        useUi.setState({ edits: { m: edit } });
        followChats([single("a"), single("b")]);
        expect([ui().drafts, ui().edits]).toEqual([{ b: "Hello" }, { a: edit }]);
    });
    it("stays where it is while nothing says where it would go", () => {
        useUi.setState({ drafts: { m: "Hello" } });
        followChats([single("a"), single("b")]);
        expect(ui().drafts).toEqual({ m: "Hello" });
    });
});

it("changes nothing for chats that are there, threads and chats that are gone", () => {
    useUi.setState({
        drafts: { a: "One", "b/$root": "Two", gone: "Three" },
        held: { "b/$root": "b" },
    });
    const before = ui();
    followChats([single("a"), joined("m", "b", "c")]);
    expect(ui()).toBe(before);
});
