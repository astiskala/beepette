import { expect, it } from "vitest";
import type { Chat } from "../domain/types.ts";
import { draftsFor, hints, invitation, type Ready } from "./outgoing.ts";

const chat = (formatting: string[]) => ({ capabilities: { formatting } }) as unknown as Chat;
const file = (rule: { caption?: boolean; maxCaption?: number }) =>
    ({ file: { info: {} }, fit: { ok: true, kind: "file", rule } }) as unknown as Ready["files"][number];
const caption = file({ caption: true, maxCaption: 10 });
const bare = file({});

it("says where the words of files go, as the messages will be built", () => {
    const say = (text: string, files: Ready["files"]) => hints(text, files, chat([]), "Signal", true);
    expect(say("Short", [caption])).toEqual([]);
    expect(say("Short", [caption, bare])).toEqual(["The words go with the first file."]);
    expect(say("Much too long for it", [caption])).toEqual(["The words go as their own message, after the files."]);
    expect(say("Short", [bare])).toEqual(["The words go as their own message, after the files."]);
    expect(say("", [bare, bare])).toEqual([]);
    expect([invitation([]), invitation([caption]), invitation([bare])]).toEqual([
        "Write a message",
        "Add a caption",
        "Write a message to go after the files",
    ]);
});

it("puts every file and the words after them in the same thread", () => {
    const thread = { first: { id: "$root" }, last: "$latest" } as Ready["thread"];
    const ready = { chat: chat([]), text: "Words", reply: undefined, thread, edits: undefined, files: [bare, bare] };
    const drafts = draftsFor({ ...ready, people: [] }, true);
    expect(drafts.map((d) => [d.text, d.thread])).toEqual(["", "", "Words"].map((text) => [text, thread]));
});

it("warns only about marks that would go out as typed", () => {
    const say = (text: string, can: string[], markers = true) => hints(text, [], chat(can), "Signal", markers);
    expect(say("**Now**", ["b"])).toEqual([]);
    expect(say("2 * 3 * 4", [])).toEqual([]);
    expect(say("**Now**", [])).toEqual(["Signal doesn't take formatting, so the marks go as typed."]);
    expect(say("**Now** and *then*", ["b"])).toEqual([
        "Signal doesn't take some of this formatting, so its marks go as typed.",
    ]);
    expect(say("**Now**", [], false)).toEqual([]);
});
