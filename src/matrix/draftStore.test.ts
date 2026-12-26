import { expect, it, vi } from "vitest";
import { DraftStore } from "./draftStore.ts";

const saved = { a: { text: "first" } };

it("never replaces unread drafts after a storage failure", async () => {
    const vault = { get: vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(saved), put: vi.fn() };
    const store = new DraftStore(vault, () => Promise.resolve(true));
    const first = store.load();
    expect(store.load()).toBe(first);
    expect(store.unsaved).toBe(true);
    await expect(first).rejects.toThrow("offline");
    store.change({});
    await store.flush();
    expect(store.unsaved).toBe(true);
    expect(vault.put).not.toHaveBeenCalled();
    expect(await store.load()).toEqual(saved);
    store.change({});
    await store.flush();
    expect(vault.put).toHaveBeenCalledWith({ drafts: {} });
    expect(store.unsaved).toBe(false);
});

it("drops queued writes when the session ends while waiting for the outbox", async () => {
    const vault = { get: vi.fn(), put: vi.fn() };
    const store = new DraftStore(vault, () => Promise.resolve(true));
    store.change(saved);
    const writing = store.flush();
    await Promise.resolve();
    store.stop();
    await writing;
    expect(vault.put).not.toHaveBeenCalled();
});

it("saves at once that a chat came back to the inbox, though typing can wait", async () => {
    const vault = { get: vi.fn(), put: vi.fn() };
    const store = new DraftStore(vault, () => Promise.resolve(true));
    store.change(saved);
    await new Promise((r) => setTimeout(r, 0));
    expect(vault.put).not.toHaveBeenCalled();
    const back = { ...saved, b: { text: "", returned: 5 } };
    store.change(back);
    await vi.waitFor(() => expect(vault.put).toHaveBeenCalledWith({ drafts: back }), 100);
});
