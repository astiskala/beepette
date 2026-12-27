/** @file Messages in threads for the demo, for the one of its networks that has them. */

import type { Message } from "../domain/types.ts";

/** Makes a reply in the thread that a message started. It quotes that message, as one from a network does. */
const reply = (text: string, id: string, senderName: string, start: string, more: Partial<Message> = {}) => ({
    body: { kind: "text" as const, text },
    thread: id,
    replyTo: { id, senderName, text: start },
    ...more,
});

const HOSTING = "Who can host in January? We need a table for six";

/** A question with its thread, and a reply to something said long before. */
export const threadLines = (chatId: string, me: string): [string, string | Partial<Message>, number][] => [
    [
        "Zofia",
        reply("Found it! It was in the blue box", `${chatId}-h60`, "Earlier message", "Load older messages to see it"),
        480,
    ],
    ["Zofia", { id: "hosting", body: { kind: "text", text: HOSTING } }, 460],
    ["Soren", reply("I can, if someone brings chairs", "hosting", "Zofia", HOSTING), 455],
    ["Soren", "The museum has the old arcade machines until March, by the way", 450],
    [me, reply("I have three folding ones", "hosting", "Zofia", HOSTING, { edited: true }), 440],
    ["Zofia", reply("Then it's settled. Soren's place on the 10th", "hosting", "Zofia", HOSTING), 430],
];
