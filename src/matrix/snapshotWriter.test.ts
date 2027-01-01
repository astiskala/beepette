import { afterEach, expect, it, vi } from "vitest";
import { SnapshotWriter } from "./snapshotWriter.ts";

afterEach(() => vi.useRealTimers());

it("serializes slow saves and combines queued requests into one fresh snapshot", async () => {
    let finish!: () => void;
    const slow = new Promise<void>((resolve) => {
        finish = resolve;
    });
    let current = 1;
    const saved: number[] = [];
    const writer = new SnapshotWriter(async () => {
        const value = current;
        if (value === 1) await slow;
        saved.push(value);
    });
    const first = writer.flush();
    await Promise.resolve();
    current = 2;
    const next = writer.flush();
    current = 3;
    expect(writer.flush()).toBe(next);
    await Promise.resolve();
    expect(saved).toEqual([]);
    finish();
    await Promise.all([first, next]);
    expect(saved).toEqual([1, 3]);
});

it("retries a failed save even if the chat list no longer changes", async () => {
    vi.useFakeTimers();
    const write = vi.fn().mockRejectedValueOnce(new Error("full")).mockResolvedValue(undefined);
    const writer = new SnapshotWriter(write);
    await writer.flush();
    await vi.advanceTimersByTimeAsync(5000);
    expect(write).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
});

it("ignores late changes and queued saves after sign-out", async () => {
    vi.useFakeTimers();
    const write = vi.fn();
    const writer = new SnapshotWriter(write);
    const queued = writer.flush();
    writer.changed();
    writer.stop();
    writer.changed();
    await queued;
    expect(vi.getTimerCount()).toBe(0);
    expect(write).not.toHaveBeenCalled();
});

it("saves the first change soon, and a list that keeps changing less often", async () => {
    vi.useFakeTimers();
    const write = vi.fn().mockResolvedValue(undefined);
    const writer = new SnapshotWriter(write);
    writer.changed();
    await vi.advanceTimersByTimeAsync(5000);
    expect(write).toHaveBeenCalledTimes(1);
    writer.changed();
    await vi.advanceTimersByTimeAsync(29_000);
    expect(write).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(write).toHaveBeenCalledTimes(2);
});

it("counts the wait from the end of a save that was under way when the list changed", async () => {
    vi.useFakeTimers();
    const write = vi.fn(() => new Promise<void>((done) => setTimeout(done, 2000)));
    const writer = new SnapshotWriter(write);
    writer.changed();
    await vi.advanceTimersByTimeAsync(6000);
    writer.changed();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(write).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(write).toHaveBeenCalledTimes(2);
});
