import { expect, it } from "vitest";
import { sharedIn } from "./shared.ts";
import type { Body, Message } from "./types.ts";

const message = (id: string, body: Body): Message => ({
    id,
    chatId: "c",
    senderId: "ana",
    senderName: "Ana",
    mine: false,
    at: Number(id),
    body,
});
const file = { name: "a", mime: "x/y" };

it("gathers photos, files and links from the messages, newest first and each link once", () => {
    const shared = sharedIn([
        message("1", { kind: "image", ...file }),
        message("2", { kind: "text", text: "see https://a.example/x, and https://b.example" }),
        message("3", { kind: "file", ...file }),
        message("4", { kind: "voice", ...file }),
        message("5", { kind: "video", ...file, caption: "https://a.example/x" }),
        message("6", {
            kind: "text",
            text: "the plan",
            rich: [{ tag: "b", children: [{ tag: "a", href: "https://c.example/", children: ["the plan"] }] }],
        }),
        message("7", { kind: "deleted" }),
    ]);
    expect(shared.pictures.map((m) => m.id)).toEqual(["5", "1"]);
    expect(shared.files.map((m) => m.id)).toEqual(["3"]);
    expect(shared.links.map((l) => [l.href, l.message.id])).toEqual([
        ["https://c.example/", "6"],
        ["https://a.example/x", "5"],
        ["https://b.example", "2"],
    ]);
});
