import { expect, it, vi } from "vitest";
import type { Conversation } from "../domain/inbox.ts";
import { Unseen, type Source } from "../source/source.ts";
import { toggleLabel } from "./actions.ts";

const convo = (id: string, ...chats: string[]) => ({ id, chats: chats.map((x) => ({ id: x })) }) as Conversation;
const label = (...chatIds: string[]) => ({ id: "l", name: "Trip", chatIds });
const sourceWith = (answer: () => Promise<void>) => {
    const change = vi.fn(answer);
    return { change, source: { label: change } as unknown as Source };
};

it("changes the label of an ordinary chat with one request", async () => {
    const { change, source } = sourceWith(() => Promise.resolve());
    await toggleLabel(source, convo("a", "a"), label("a"));
    expect(change.mock.calls).toEqual([["l", "a", false]]);
    change.mockClear();
    await toggleLabel(source, convo("m", "a", "b"), label());
    expect(change.mock.calls).toEqual([["l", "m", true]]);
});

it("takes out every link of a merged chat, also when one doesn't show yet", async () => {
    const { change, source } = sourceWith(() => Promise.reject(new Unseen()));
    await toggleLabel(source, convo("m", "a", "b"), label("a", "b"));
    expect(change.mock.calls).toEqual([
        ["l", "a", false],
        ["l", "b", false],
    ]);
});

it("reports a change that failed", async () => {
    const { source } = sourceWith(() => Promise.reject(new Error("No.")));
    await expect(toggleLabel(source, convo("a", "a"), label("a"))).rejects.toThrow("No.");
});
