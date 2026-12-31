import {
    VerificationPhase,
    VerificationRequestEvent,
    VerifierEvent,
    type ShowSasCallbacks,
    type VerificationRequest,
} from "matrix-js-sdk/lib/crypto-api";
import { expect, it, vi } from "vitest";
import type { CompareEmoji } from "../source/source.ts";
import { compareWithPeer } from "./emojiVerification.ts";

const EMOJI: [string, string][] = [
    ["🐶", "Dog"],
    ["🐱", "Cat"],
];

/** Another device that does what the test says, behind the library's request and verifier. */
function peer({ timeout = null as number | null, emoji = true } = {}) {
    const listeners = new Map<string, Set<(shown: ShowSasCallbacks) => void>>();
    const on = (name: string, l: () => void) => void listeners.set(name, (listeners.get(name) ?? new Set()).add(l));
    const off = (name: string, l: () => void) => void listeners.get(name)?.delete(l);
    const done = Promise.withResolvers<undefined>();
    // The library ignores this one too.
    done.promise.catch(() => undefined);
    const confirm = vi.fn(() => Promise.resolve());
    const sas = emoji ? { emoji: EMOJI } : { decimal: [1, 2, 3] };
    const shown = { sas, confirm } as unknown as ShowSasCallbacks;
    const tell = (name: string) => listeners.get(name)?.forEach((l) => l(shown));
    const verifier = { on, off, getShowSasCallbacks: () => null, verify: () => done.promise };
    const state = {
        phase: VerificationPhase.Requested,
        pending: true,
        timeout,
        verifier: undefined,
        startVerification: vi.fn(() => Promise.resolve(verifier)),
        on,
        off,
    };
    return {
        request: state as unknown as VerificationRequest,
        confirm,
        /** How many listeners are left behind. */
        listening: () => [...listeners.values()].reduce((n, l) => n + l.size, 0),
        /** Accepts, and waits until this browser is ready for the emojis. */
        accept: async () => {
            state.phase = VerificationPhase.Ready;
            tell(VerificationRequestEvent.Change);
            await vi.waitFor(() => expect(listeners.get(VerifierEvent.ShowSas)?.size).toBe(1));
        },
        cancel: () => {
            state.phase = VerificationPhase.Cancelled;
            state.pending = false;
            tell(VerificationRequestEvent.Change);
            done.reject(new Error("Verification cancelled by them with code m.user: DEVICE"));
        },
        show: () => tell(VerifierEvent.ShowSas),
        finish: () => done.resolve(undefined),
    };
}
/** Accepts a request and shows the emojis. Gives the person's answer back to the test. */
async function shownTo(other: ReturnType<typeof peer>, compare: ReturnType<typeof vi.fn<CompareEmoji>>) {
    await other.accept();
    other.show();
    expect(compare).toHaveBeenCalledOnce();
    return compare.mock.calls[0]?.[1] ?? (() => undefined);
}
const open = () => new AbortController().signal;
/** The other device has this browser's word already. */
const told = Promise.resolve();

it("finishes only once the person and the other device agree", async () => {
    const other = peer();
    const compare = vi.fn<CompareEmoji>();
    let finished = false;
    const result = compareWithPeer(other.request, compare, told, open()).then(() => (finished = true));
    const answer = await shownTo(other, compare);
    expect(compare.mock.calls[0]?.[0]).toEqual(EMOJI);
    other.finish();
    await new Promise((r) => setTimeout(r));
    expect([finished, other.confirm.mock.calls.length]).toEqual([false, 0]);
    answer(true);
    await result;
    expect(other.confirm).toHaveBeenCalledOnce();
    expect(other.listening()).toBe(0);
});

it("waits until the other device has been told, also when the library is done earlier", async () => {
    const other = peer();
    const compare = vi.fn<CompareEmoji>();
    const word = Promise.withResolvers<undefined>();
    let finished = false;
    const result = compareWithPeer(other.request, compare, word.promise, open()).then(() => (finished = true));
    (await shownTo(other, compare))(true);
    other.finish();
    await new Promise((r) => setTimeout(r));
    expect(finished).toBe(false);
    word.resolve(undefined);
    await result;
});

it("confirms nothing when the emojis differ", async () => {
    const other = peer();
    const compare = vi.fn<CompareEmoji>();
    const result = expect(compareWithPeer(other.request, compare, told, open())).rejects.toThrow(
        "The emojis didn't match",
    );
    (await shownTo(other, compare))(false);
    await result;
    expect(other.confirm).not.toHaveBeenCalled();
    expect(other.listening()).toBe(0);
});

it("explains without codes or ids that the other device cancelled, before or after it accepted", async () => {
    const early = peer();
    const refused = expect(compareWithPeer(early.request, vi.fn(), told, open())).rejects.toThrow(
        /^The verification stopped/,
    );
    early.cancel();
    await refused;
    const late = peer();
    const compare = vi.fn<CompareEmoji>();
    const stopped = expect(compareWithPeer(late.request, compare, told, open())).rejects.toThrow(
        /^The verification stopped/,
    );
    const answer = await shownTo(late, compare);
    late.cancel();
    await stopped;
    answer(true);
    expect(late.confirm).not.toHaveBeenCalled();
});

it("stops when the dialog closes, and takes no answer after that", async () => {
    const other = peer();
    const compare = vi.fn<CompareEmoji>();
    const dialog = new AbortController();
    const result = expect(compareWithPeer(other.request, compare, told, dialog.signal)).rejects.toThrow();
    const answer = await shownTo(other, compare);
    dialog.abort();
    await result;
    answer(true);
    expect(other.confirm).not.toHaveBeenCalled();
    expect(other.listening()).toBe(0);
});

it("says that the request expired", async () => {
    const other = peer({ timeout: 20 });
    await expect(compareWithPeer(other.request, vi.fn(), told, open())).rejects.toThrow(/^The request expired/);
    expect(other.listening()).toBe(0);
});

it("points to the recovery key when the other device has no emojis", async () => {
    const other = peer({ emoji: false });
    const compare = vi.fn<CompareEmoji>();
    const result = expect(compareWithPeer(other.request, compare, told, open())).rejects.toThrow("can't show emojis");
    await other.accept();
    other.show();
    await result;
    expect(compare).not.toHaveBeenCalled();
});
