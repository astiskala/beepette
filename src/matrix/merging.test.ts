// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Chat, MergedChat } from "../domain/types.ts";
import { Unseen } from "../source/source.ts";
import { newGuard } from "./guard.ts";
import * as merges from "./merges.ts";
import { Merging } from "./merging.ts";
import { testClient } from "./testing.ts";

vi.mock("./merges.ts");

const client = testClient(() => Promise.resolve(Response.json({})));
let merged: MergedChat[];
let pinned: boolean;
let listeners: Set<() => void>;
const arrives = (m: MergedChat[]) => {
    merged = m;
    listeners.forEach((l) => l());
};
const chat = (id: string) =>
    ({
        id,
        name: id,
        group: false,
        route: { state: "clear" },
        ...(pinned ? { pinOrder: 1 } : {}),
        ...(id === "!plain:s" ? {} : { picture: `mxc://s/${id}` }),
    }) as unknown as Chat;
const merging = () =>
    new Merging(newGuard(), {
        client: () => client,
        chat,
        labels: () => [],
        merged: () => merged,
        subscribe: (l) => {
            listeners.add(l);
            return () => listeners.delete(l);
        },
        refresh: () => undefined,
    });

beforeEach(() => {
    vi.useFakeTimers();
    vi.resetAllMocks();
    merged = [];
    pinned = false;
    listeners = new Set();
    vi.mocked(merges.create).mockResolvedValue("!new:s");
    vi.mocked(merges.setMember).mockResolvedValue(() => Promise.resolve());
    vi.mocked(merges.end).mockResolvedValue([]);
});
afterEach(() => vi.useRealTimers());

it("doesn't call a change done that Beeper accepted but never showed", async () => {
    const m = merging();
    const results = [
        () => m.merge("Dana", ["!a:s", "!b:s"]),
        () => m.regroup("!m:s", "!a:s", true),
        async () => {
            merged = [{ id: "!m:s", name: "Dana", chatIds: ["!a:s"] }];
            await m.split("!m:s");
        },
    ];
    for (const change of results) {
        const result = change().catch((e: unknown) => e);
        await vi.advanceTimersByTimeAsync(15_000);
        expect(await result).toBeInstanceOf(Unseen);
    }
    expect(listeners.size).toBe(0);
});
it("finishes as soon as the change shows, however late", async () => {
    const result = merging().merge("Dana", ["!a:s", "!b:s"]);
    await vi.advanceTimersByTimeAsync(14_000);
    arrives([{ id: "!new:s", name: "Dana", chatIds: ["!a:s", "!b:s"] }]);
    expect(await result).toBe("!new:s");
});
it("gives a new merged chat the picture that shows for its first chat with one, as Beeper reads no other", async () => {
    const result = merging().merge("Dana", ["!plain:s", "!a:s"]);
    await vi.advanceTimersByTimeAsync(0);
    arrives([{ id: "!new:s", name: "Dana", chatIds: ["!plain:s", "!a:s"] }]);
    await result;
    expect(merges.describe).toHaveBeenCalledWith(client, "Dana", ["!plain:s", "!a:s"], "mxc://s/!a:s");
});
it("brings a split chat back only once its pin shows too, so that its place can be kept", async () => {
    const tags = { "m.favourite": { order: 0.5 } };
    vi.spyOn(client, "getRoom").mockReturnValue({ tags } as never);
    const tag = vi.spyOn(client, "setRoomTag").mockResolvedValue({});
    vi.mocked(merges.end).mockResolvedValue([{ type: "m.space.child", key: "!a:s", content: {} }]);
    const undo = await merging().split("!m:s");
    let back = false;
    const result = undo().then(() => (back = true));
    await vi.advanceTimersByTimeAsync(0);
    arrives([{ id: "!new:s", name: "Dana", chatIds: ["!a:s"] }]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(tag).toHaveBeenCalledWith("!new:s", "m.favourite", { order: 0.5 });
    expect(back).toBe(false);
    pinned = true;
    arrives(merged);
    await result;
    expect(back).toBe(true);
});
it("makes one change at a time, so that each checks what the last one left", async () => {
    const m = merging();
    const first = m.merge("Dana", ["!a:s", "!b:s"]);
    const second = m.regroup("!new:s", "!c:s", true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(merges.setMember).not.toHaveBeenCalled();
    arrives([{ id: "!new:s", name: "Dana", chatIds: ["!a:s", "!b:s"] }]);
    await first;
    await vi.advanceTimersByTimeAsync(0);
    expect(merges.setMember).toHaveBeenCalledOnce();
    arrives([{ id: "!new:s", name: "Dana", chatIds: ["!a:s", "!b:s", "!c:s"] }]);
    await second;
});
