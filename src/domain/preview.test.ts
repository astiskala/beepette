import { describe, expect, it } from "vitest";
import { bodyText, previewOf, reactionText, searchable } from "./preview.ts";
import { firstLetter, hueOf, inShort } from "./text.ts";
import type { Body, Message } from "./types.ts";

const message = (body: Body, o: Partial<Message> = {}): Message => ({
    id: "1",
    chatId: "c",
    senderId: "ana",
    senderName: "Ana Silva",
    mine: false,
    at: 1,
    body,
    ...o,
});
const text = { kind: "text", text: "hi" } as const;

describe("the line under a chat's name", () => {
    it("has words for every kind of message", () => {
        const file = { name: "a.bin", mime: "x/y" };
        const cases: [Body, string][] = [
            [text, "hi"],
            [{ kind: "notice", text: "Ana joined" }, "Ana joined"],
            [{ kind: "image", ...file }, "Photo"],
            [{ kind: "image", ...file, caption: "us" }, "us"],
            [{ kind: "video", ...file }, "Video"],
            [{ kind: "video", ...file, loops: true }, "GIF"],
            [{ kind: "audio", ...file }, "a.bin"],
            [{ kind: "file", ...file, caption: "the plan" }, "the plan"],
            [{ kind: "voice", ...file }, "Voice message"],
            [{ kind: "call", video: false }, "Call"],
            [{ kind: "call", video: true }, "Video call"],
            [{ kind: "deleted" }, "Message deleted"],
            [{ kind: "locked", reason: "no key" }, "Can't be read yet"],
            [{ kind: "unsupported", what: "a poll" }, "a poll"],
            [{ kind: "poll", question: "Which day?", options: [], most: 1, voters: 0 }, "Poll: Which day?"],
            [{ kind: "location", text: "Location: Harbour\nPier 4" }, "Location: Harbour"],
            [{ kind: "location", text: "" }, "Location"],
        ];
        for (const [body, words] of cases) expect(bodyText(body)).toBe(words);
    });
    it("keeps a spoiler to itself, here and where a message is quoted", () => {
        const rich = ["It was ", { tag: "spoiler" as const, children: ["the butler"] }, "!"];
        const words = { kind: "text" as const, text: "It was the butler!", rich };
        expect(previewOf(message(words), false)).toBe("It was (spoiler)!");
        expect(reactionText("Ana", "👍", message(words))).toBe("Ana reacted 👍 to “It was (spoiler)!”");
        const file = { name: "a.png", mime: "image/png" };
        const photo: Body = { kind: "image", ...file, caption: "It was the butler!", rich };
        expect(bodyText(photo)).toBe("It was (spoiler)!");
        expect(searchable(words)).toBe("It was the butler!");
    });
    it("names the sender only where that helps", () => {
        expect(previewOf(message(text), true)).toBe("Ana: hi");
        expect(previewOf(message(text), false)).toBe("hi");
        expect(previewOf(message({ kind: "notice", text: "Ana joined" }), true)).toBe("Ana joined");
        expect(previewOf(message(text, { mine: true }), true)).toBe("You: hi");
    });
    it("says when a message may not have gone out, but not for an edit of one that did", () => {
        expect(previewOf(message(text, { mine: true, delivery: "failed" }), false)).toBe("Not sent: hi");
        expect(previewOf(message(text, { mine: true, delivery: "unknown" }), false)).toBe("May not be sent: hi");
        expect(previewOf(message(text, { mine: true, delivery: "failed", edited: true }), false)).toBe("You: hi");
    });
});

describe("the picture that stands for a name", () => {
    it("uses the whole first character, and always the same colour", () => {
        expect(["ana", "👩‍🚀 x", "émile", ""].map(firstLetter)).toEqual(["A", "👩", "É", ""]);
        expect(hueOf("Ana")).toBe(hueOf("Ana"));
        expect(hueOf("a long name with 🙂")).toBeLessThan(360);
    });
});

describe("a reaction in the chat list", () => {
    it("says who reacted, to what, and leaves out words it doesn't have", () => {
        expect(reactionText("You", "👍", message(text))).toBe("You reacted 👍 to “hi”");
        expect(reactionText("Ana Silva", "❤️", message({ kind: "image", name: "a", mime: "image/png" }))).toBe(
            "Ana reacted ❤️ to a photo",
        );
        expect(reactionText("You", "👍", undefined)).toBe("You reacted 👍");
        expect(reactionText("You", "👍", message({ kind: "deleted" }))).toBe("You reacted 👍");
    });
});

describe("the words search can find", () => {
    it("takes text, captions and file names, and nothing that can't be read", () => {
        const file = { name: "a.bin", mime: "x/y" };
        const cases: [Body, string | undefined][] = [
            [text, "hi"],
            [{ kind: "image", ...file, caption: "us" }, "us"],
            [{ kind: "image", ...file }, undefined],
            [{ kind: "file", ...file, caption: "the plan" }, "the plan a.bin"],
            [{ kind: "deleted" }, undefined],
            [{ kind: "locked", reason: "no key" }, undefined],
        ];
        for (const [body, words] of cases) expect(searchable(body)).toBe(words);
    });
});

it("names a few things, and counts the rest", () => {
    expect(inShort(["WhatsApp", "Signal"])).toBe("WhatsApp and Signal");
    expect(inShort(["WhatsApp", "Signal", "Telegram", "Slack"])).toBe("WhatsApp, Signal and 2 more");
});
