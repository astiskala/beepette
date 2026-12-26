// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { record } from "./record.ts";

const track = { stop: vi.fn() };
let allow: () => void;
let finish: (event?: string) => void;
let started: number;
let breaks: boolean;

beforeEach(() => {
    track.stop.mockClear();
    started = 0;
    breaks = false;
    const getUserMedia = () => new Promise((r) => (allow = () => r({ getTracks: () => [track] })));
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
    vi.stubGlobal(
        "MediaRecorder",
        class extends EventTarget {
            state = "inactive";
            start() {
                if (breaks) throw new Error("not supported");
                finish = (event = "stop") => this.dispatchEvent(new Event(event));
                started++;
                this.state = "recording";
            }
            stop() {
                if (breaks) throw new Error("stop failed");
                this.state = "inactive";
            }
        },
    );
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

it("never starts the microphone for someone who has left the chat meanwhile", async () => {
    const left = new AbortController();
    const recording = record(left.signal);
    left.abort();
    allow();
    await expect(recording).rejects.toThrow();
    expect([started, track.stop.mock.calls.length]).toEqual([0, 1]);
});

it("turns the microphone off when recording can't start", async () => {
    breaks = true;
    const recording = record(new AbortController().signal);
    allow();
    await expect(recording).rejects.toThrow("not supported");
    expect(track.stop).toHaveBeenCalledOnce();
});

it("turns the microphone off at once when cancelled, whatever the recorder does", async () => {
    const recording = record(new AbortController().signal);
    allow();
    (await recording).cancel();
    expect([started, track.stop.mock.calls.length]).toEqual([1, 1]);
});

it("releases the microphone before the browser finishes writing the recording", async () => {
    const starting = record(new AbortController().signal);
    allow();
    const recording = await starting;
    const stopping = recording.stop();
    expect(track.stop).toHaveBeenCalledOnce();
    finish();
    await expect(stopping).resolves.toBeUndefined();
    expect(track.stop).toHaveBeenCalledOnce();
});

it("releases the microphone even if stopping the recorder throws", async () => {
    const starting = record(new AbortController().signal);
    allow();
    const recording = await starting;
    breaks = true;
    await expect(recording.stop()).rejects.toThrow("stop failed");
    expect(track.stop).toHaveBeenCalledOnce();
});

it("does not accept a partial clip after a recorder error", async () => {
    const starting = record(new AbortController().signal);
    allow();
    const recording = await starting;
    finish("error");
    await expect(recording.ended).resolves.toBe(false);
    expect(track.stop).toHaveBeenCalledOnce();
    finish();
    await expect(recording.stop()).rejects.toThrow("did not finish");
    expect(track.stop).toHaveBeenCalledOnce();
});

it("fails cleanly if the browser never confirms the recorder stopped", async () => {
    vi.useFakeTimers();
    const starting = record(new AbortController().signal);
    allow();
    const recording = await starting;
    const failed = expect(recording.stop()).rejects.toThrow("did not finish");
    expect(track.stop).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(15_000);
    await failed;
});
