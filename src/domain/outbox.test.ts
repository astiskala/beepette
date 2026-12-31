import { beforeEach, describe, expect, it, vi } from "vitest";
import { Outbox, type Outcome, type Queued } from "./outbox.ts";

const item = (id: string, chatId = "a") => ({ id, chatId, accountId: "wa", text: id, at: 1 });
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("outbox", () => {
    let sent: string[],
        saved: Queued[],
        answers: Outcome[],
        box: Outbox,
        failSave: boolean,
        unkept: Set<string>,
        finished: string[];
    const states = (chat = "a") => box.in(chat).map((i) => `${i.id} ${i.state}`);
    const make = (onSave?: (items: Queued[]) => void) =>
        new Outbox({
            save: (items) => {
                if (failSave) return Promise.reject(new Error("full"));
                saved = items;
                onSave?.(items);
                return Promise.resolve();
            },
            secure: (i) => (unkept.has(i.id) ? Promise.reject(new Error("full")) : Promise.resolve()),
            deliver: (i) => {
                // Whatever leaves must already be on disk, marked as leaving.
                expect(saved.find((s) => s.id === i.id)?.state).toBe("sending");
                sent.push(`${i.chatId}/${i.id}`);
                return Promise.resolve(answers.shift() ?? { kind: "accepted" });
            },
            dropped: () => undefined,
            finished: (i) => finished.push(i.id),
            changed: () => undefined,
            trouble: () => undefined,
        });
    beforeEach(() => {
        sent = [];
        saved = [];
        answers = [];
        failSave = false;
        unkept = new Set();
        finished = [];
        box = make();
        box.setOnline(true);
    });

    it("does not start delivery if the session ends during the final save", async () => {
        box = make((items) => {
            if (items[0]?.state === "sending") box.stop();
        });
        box.setOnline(true);
        box.add(item("1"));
        await settle();
        expect(saved[0]?.state).toBe("sending");
        expect(sent).toEqual([]);
    });

    it("sends each message once, in order, to its own chat", async () => {
        for (let i = 0; i < 200; i++) box.add(item(`m${i}`, i % 3 ? "a" : "b"));
        await vi.waitFor(() => expect(sent).toHaveLength(200));
        const order = (c: string) => sent.filter((s) => s.startsWith(c)).map((s) => Number(s.slice(3)));
        for (const c of ["a", "b"]) expect(order(c)).toEqual([...order(c)].sort((x, y) => x - y));
        expect(new Set(sent).size).toBe(200);
        expect(sent.every((s) => s.startsWith(Number(s.slice(3)) % 3 ? "a" : "b"))).toBe(true);
        await vi.waitFor(() => expect(saved).toEqual([]));
    });
    it("asks before repeating a message with an unknown outcome, and holds back the next", async () => {
        answers = [{ kind: "unknown" }];
        box.add(item("1"));
        box.add(item("2"));
        box.add(item("other", "b"));
        await settle();
        expect([sent, states()]).toEqual([
            ["a/1", "b/other"],
            ["1 unknown", "2 waiting"],
        ]);
        expect(saved.map((i) => i.id)).toEqual(["1", "2"]);
        box.setOnline(false);
        box.setOnline(true);
        await settle();
        expect(sent).toHaveLength(2);
        box.retry("1");
        await settle();
        expect([sent.slice(2), states()]).toEqual([["a/1", "a/2"], []]);
    });
    it("never sends a message whose file isn't saved, and doesn't hold up other chats", async () => {
        unkept.add("1");
        box.add(item("1"));
        box.add(item("2"));
        box.add(item("other", "b"));
        await settle();
        expect([sent, states()]).toEqual([["b/other"], ["1 failed", "2 waiting"]]);
        unkept.clear();
        box.retry("1");
        await settle();
        expect(sent).toEqual(["b/other", "a/1", "a/2"]);
    });
    it.each(["discarded", "confirmed", "accepted"])(
        "keeps saying so until a message that was %s is gone from storage too, and then drops its file",
        async (how) => {
            box.setOnline(false);
            box.add(item("1"));
            await settle();
            if (how === "accepted") {
                // Storage breaks between the last save and the answer.
                answers = [
                    {
                        get kind() {
                            failSave = true;
                            return "accepted" as const;
                        },
                    },
                ];
                box.setOnline(true);
            }
            if (how !== "accepted") failSave = true;
            if (how === "discarded") box.discard("1");
            if (how === "confirmed") box.confirm("1");
            await settle();
            expect(saved).toHaveLength(1);
            expect([states(), box.unsaved, finished]).toEqual([[], true, []]);
            failSave = false;
            await vi.waitFor(() => expect([saved, finished, box.unsaved]).toEqual([[], ["1"], false]), 3000);
            expect(sent.length).toBe(how === "accepted" ? 1 : 0);
        },
    );
    it("drops the doubt when the message turns up in the chat", async () => {
        answers = [{ kind: "unknown" }];
        box.add(item("1"));
        box.add(item("2"));
        await settle();
        box.confirm("1");
        await settle();
        expect([sent, states()]).toEqual([["a/1", "a/2"], []]);
    });
    describe("a message that may have been sent already", () => {
        const doubtful = async () => {
            answers = [{ kind: "unknown" }];
            box.add(item("1"));
            await settle();
        };
        it("is still in doubt when another try is turned down", async () => {
            await doubtful();
            answers = [{ kind: "rejected", reason: "No." }];
            box.retry("1");
            await settle();
            expect(box.in("a")).toMatchObject([{ state: "unknown", problem: "No." }]);
        });
        it("is still in doubt when another try can't be saved", async () => {
            await doubtful();
            failSave = true;
            box.retry("1");
            await settle();
            expect(box.in("a")).toMatchObject([
                { state: "unknown", problem: expect.stringMatching(/couldn't save/) as string },
            ]);
        });
        it("is still in doubt when the page closes before another try", async () => {
            await doubtful();
            box.setOnline(false);
            box.retry("1");
            await settle();
            expect(saved).toMatchObject([{ state: "waiting" }]);
            const left = saved;
            box = make();
            box.restore(left);
            expect(states()).toEqual(["1 unknown"]);
        });
    });
    it("waits while offline, then sends", async () => {
        box.setOnline(false);
        box.add(item("1"));
        await settle();
        expect([sent, saved.length]).toEqual([[], 1]);
        box.setOnline(true);
        await settle();
        expect(sent).toEqual(["a/1"]);
    });
    it("tries again by itself only when the server asked it to wait", async () => {
        answers = [{ kind: "later", ms: 5 }];
        box.add(item("1"));
        box.add(item("2"));
        await vi.waitFor(() => expect(sent).toEqual(["a/1", "a/1", "a/2"]));
    });
    it("sends nothing by itself after a reload", async () => {
        box = make();
        box.restore([
            { ...item("1"), state: "sending" },
            { ...item("2"), state: "waiting" },
        ]);
        box.setOnline(true);
        await settle();
        expect([sent, states()]).toEqual([[], ["1 unknown", "2 failed"]]);
        expect(box.discard("1")).toBe(true);
        await settle();
        expect([sent, states()]).toEqual([[], ["2 failed"]]);
    });
    it("never sends what it couldn't save, and can't recall what is leaving", async () => {
        failSave = true;
        box.add(item("1"));
        await settle();
        expect([sent, states()]).toEqual([[], ["1 failed"]]);
        failSave = false;
        box = new Outbox({
            save: () => Promise.resolve(),
            deliver: () => new Promise(() => undefined),
            dropped: () => undefined,
            finished: () => undefined,
            changed: () => undefined,
            trouble: () => undefined,
            secure: () => Promise.resolve(),
        });
        box.setOnline(true);
        box.add(item("2"));
        await settle();
        expect(box.discard("2")).toBe(false);
    });
    it("says so at once when a message that has to wait couldn't be saved", async () => {
        box.setOnline(false);
        failSave = true;
        box.add(item("1"));
        await settle();
        expect(box.in("a")).toMatchObject([
            { state: "failed", problem: expect.stringMatching(/couldn't save/) as string },
        ]);
        expect(box.unsaved).toBe(true);
        failSave = false;
        box.retry("1");
        await settle();
        expect([states(), box.unsaved, saved.length]).toEqual([["1 waiting"], false, 1]);
        box.setOnline(true);
        await settle();
        expect([sent, box.unsaved]).toEqual([["a/1"], false]);
    });
    it("doesn't repeat a message that turned up while the repeat was being saved", async () => {
        const deliver = vi.fn(() => Promise.resolve<Outcome>({ kind: "accepted" }));
        const nothing = () => undefined;
        const save = () => Promise.resolve();
        box = new Outbox({
            save,
            secure: save,
            deliver,
            dropped: nothing,
            finished: nothing,
            changed: nothing,
            trouble: nothing,
        });
        box.restore([{ ...item("1"), state: "unknown" }]);
        box.setOnline(true);
        box.retry("1");
        box.confirm("1");
        await settle();
        expect([deliver.mock.calls.length, states()]).toEqual([0, []]);
    });
    it("doesn't get stuck when delivery itself breaks, and never assumes it failed", async () => {
        let broken = true;
        const tried: string[] = [];
        box = new Outbox({
            save: () => Promise.resolve(),
            deliver: (i) => {
                tried.push(i.id);
                return broken ? Promise.reject(new Error("bug")) : Promise.resolve({ kind: "accepted" });
            },
            dropped: () => undefined,
            finished: () => undefined,
            changed: () => undefined,
            trouble: () => undefined,
            secure: () => Promise.resolve(),
        });
        box.setOnline(true);
        box.add(item("1"));
        await settle();
        expect(states()).toEqual(["1 unknown"]);
        broken = false;
        box.retry("1");
        await settle();
        expect([tried, states()]).toEqual([["1", "1"], []]);
    });
    it("keeps to the wait the server asked for, even when more is written meanwhile", async () => {
        answers = [{ kind: "later", ms: 40 }];
        box.add(item("1"));
        await settle();
        box.add(item("2"));
        box.setOnline(false);
        box.setOnline(true);
        await settle();
        expect(sent).toEqual(["a/1"]);
        await vi.waitFor(() => expect(sent).toEqual(["a/1", "a/1", "a/2"]));
    });
    it("lists the chats that hold something, and ignores ids it doesn't know", async () => {
        box.setOnline(false);
        box.add(item("1"));
        box.add(item("2", "b"));
        await settle();
        expect([box.chats(), box.has("1"), box.has("x"), box.discard("x")]).toEqual([["a", "b"], true, false, false]);
        box.retry("x");
        box.confirm("x");
        expect(states()).toEqual(["1 waiting"]);
    });
});
