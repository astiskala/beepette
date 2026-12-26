import { describe, expect, it } from "vitest";
import type { Queued } from "../domain/outbox.ts";
import type { Message } from "../domain/types.ts";
import type { Place } from "./rooms.ts";
import { queue, QueuedFiles, withQueued } from "./queue.ts";

const queued = (id: string, more: Partial<Queued> = {}): Queued => ({
    id,
    chatId: "a",
    accountId: "wa",
    text: `text ${id}`,
    at: 9,
    state: "unknown",
    ...more,
});
const message = (id: string, more: Partial<Message> = {}): Message => ({
    id,
    chatId: "a",
    senderId: "me",
    senderName: "You",
    mine: true,
    at: 1,
    body: { kind: "text", text: "old" },
    ...more,
});

describe("messages still in this browser", () => {
    it("shows new ones at the end, and an edit on the message it changes", () => {
        const shown = withQueued([message("$1"), message("$2")], [queued("n"), queued("e", { edits: "$1" })], "me");
        expect(shown.map((m) => [m.id, "text" in m.body && m.body.text, m.queuedId])).toEqual([
            ["$1", "text e", "e"],
            ["$2", "old", undefined],
            ["queued-n", "text n", "n"],
        ]);
        expect(shown[0]).toMatchObject({ edited: true, delivery: "unknown" });
    });
    it.each([
        ["isn't loaded", []],
        ["was deleted meanwhile", [message("$1", { body: { kind: "deleted" } })]],
    ])("shows an edit by itself when its message %s, so it can't hold up the chat unseen", (_why, messages) => {
        const last = withQueued(messages, [queued("e", { edits: "$1" })], "me").at(-1);
        expect(last).toMatchObject({ queuedId: "e", edited: true, delivery: "unknown", body: { text: "text e" } });
    });
    it("keeps no words of a disappearing message it answers", () => {
        const quoted = (more: Partial<Message>) =>
            queue("t", "a", {} as Place, 1, { text: "Ok", replyTo: message("m", more) }).replyTo?.text;
        const body = { kind: "text", text: "the code" } as const;
        expect([quoted({ body }), quoted({ body, disappears: {} })]).toEqual(["the code", "Disappearing message"]);
    });
    it("shows a queued file with its caption", () => {
        const file = { kind: "file", name: "a.txt", mime: "text/plain" } as const;
        const [m] = withQueued([], [queued("f", { file, text: "Look", problem: "Too big" })], "me");
        expect(m).toMatchObject({ body: { ...file, caption: "Look" }, problem: "Too big" });
    });
});

describe("the files of queued messages", () => {
    const blob = new Blob(["hi"]);
    const info = { kind: "file", name: "a.txt", mime: "text/plain" } as const;
    const read = async (files: QueuedFiles) => new TextDecoder().decode(await files.read("1"));
    const store = (more = {}) => {
        const saved = new Map<string, Blob>();
        return {
            saved,
            saveOutbox: () => Promise.resolve(),
            putFile: (id: string, f: Blob) => Promise.resolve(void saved.set(id, f)),
            getFile: (id: string) => Promise.resolve(saved.get(id)?.arrayBuffer()),
            dropFile: (id: string) => Promise.resolve(void saved.delete(id)),
            ...more,
        };
    };
    it("can be read at once, after saving, and not after they are dropped", async () => {
        const s = store();
        const files = new QueuedFiles(s);
        files.addAll("1", { info, data: blob });
        expect(await read(files)).toBe("hi");
        await Promise.resolve();
        expect(await read(files)).toBe("hi");
        files.dropAll({ id: "1", file: info } as Queued);
        await new Promise((r) => setTimeout(r));
        expect(await files.read("1")).toBeUndefined();
    });
    it("only count as kept once the file is saved, whatever happens to its smaller picture", async () => {
        const [saved, broken] = [new Map<string, Blob>(), new Set(["1", "2.small"])];
        const files = new QueuedFiles(
            store({
                putFile: (id: string, f: Blob) =>
                    broken.has(id) ? Promise.reject(new Error("full")) : Promise.resolve(void saved.set(id, f)),
            }),
        );
        const small = { data: blob, width: 1, height: 1, bytes: 2 };
        for (const id of ["1", "2"]) files.addAll(id, { info, data: blob, small });
        await expect(files.secure("1")).rejects.toThrow();
        await expect(files.secure("2")).resolves.toBeUndefined();
        broken.clear();
        await expect(files.secure("1")).resolves.toBeUndefined();
        expect(saved.has("1")).toBe(true);
        expect(files.unsaved).toBe(false);
    });
    it("stay in memory when they can't be saved", async () => {
        const files = new QueuedFiles(store({ putFile: () => Promise.reject(new Error("full")) }));
        files.addAll("1", { info, data: blob });
        await new Promise((r) => setTimeout(r));
        expect(await read(files)).toBe("hi");
        expect(files.unsaved).toBe(true);
        files.dropAll({ id: "1", file: info } as Queued);
        expect(files.unsaved).toBe(false);
    });
    it("don't come back when saving them ends after they were dropped", async () => {
        let done = (): void => undefined;
        const s = store();
        const files = new QueuedFiles({
            ...s,
            putFile: (id, f) => new Promise((r) => (done = () => r(void s.saved.set(id, f)))),
        });
        files.addAll("1", { info, data: blob });
        const saving = files.secure("1").catch(() => undefined);
        files.dropAll({ id: "1", file: info } as Queued);
        done();
        await saving;
        await new Promise((r) => setTimeout(r));
        expect([...s.saved.keys()]).toEqual([]);
    });
});
