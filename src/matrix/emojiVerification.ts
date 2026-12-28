import {
    VerificationPhase,
    VerificationRequestEvent,
    VerifierEvent,
    type ShowSasCallbacks,
    type VerificationRequest,
} from "matrix-js-sdk/lib/crypto-api";
import { VerificationMethod } from "matrix-js-sdk/lib/types";
import type { CompareEmoji } from "../source/source.ts";

/** An error in words for the person. The library's own name codes and devices. */
class Told extends Error {}

/** What to say when the other device, the server or the library gave up. */
const STOPPED = "The verification stopped before it was finished. Try again, or use your recovery key.";
/** What to say when nobody answered in time. */
const EXPIRED = "The request expired. Try again, or use your recovery key.";

/** Waits for a result, but no longer than until `signal` aborts. */
async function untilAbort<T>(task: Promise<T>, signal: AbortSignal): Promise<T> {
    const stopped = Promise.withResolvers<never>();
    const abort = () => stopped.reject(signal.reason);
    signal.addEventListener("abort", abort);
    if (signal.aborted) abort();
    try {
        return await Promise.race([task, stopped.promise]);
    } finally {
        signal.removeEventListener("abort", abort);
    }
}

/** Waits for another device to accept or start this request. */
function waitForPeer(req: VerificationRequest, signal: AbortSignal): Promise<void> {
    const ready = Promise.withResolvers<undefined>();
    const changed = () => {
        if (req.phase === VerificationPhase.Ready || req.phase === VerificationPhase.Started) ready.resolve(undefined);
        else if (!req.pending) ready.reject(new Told(STOPPED));
    };
    req.on(VerificationRequestEvent.Change, changed);
    changed();
    return untilAbort(ready.promise, signal).finally(() => req.off(VerificationRequestEvent.Change, changed));
}

/** Runs the exchange from the request to the end. Rejects unless both sides said that the emojis match. */
async function exchange(
    req: VerificationRequest,
    compare: CompareEmoji,
    told: Promise<void>,
    signal: AbortSignal,
): Promise<void> {
    await waitForPeer(req, signal);
    const verifier = req.verifier ?? (await untilAbort(req.startVerification(VerificationMethod.Sas), signal));
    const confirmed = Promise.withResolvers<undefined>();
    let asked = false;
    const show = (shown: ShowSasCallbacks) => {
        if (asked) return;
        asked = true;
        if (!shown.sas.emoji) {
            confirmed.reject(new Told("The other device can't show emojis. Use your recovery key."));
            return;
        }
        compare(shown.sas.emoji, (same) => {
            // What is said after the end must not sign anything.
            if (signal.aborted || !req.pending) return;
            if (same) void shown.confirm().then(() => confirmed.resolve(undefined), confirmed.reject);
            else confirmed.reject(new Told("The emojis didn't match, so this browser wasn't verified."));
        });
    };
    verifier.on(VerifierEvent.ShowSas, show);
    try {
        const ready = verifier.getShowSasCallbacks();
        if (ready) show(ready);
        await untilAbort(Promise.all([confirmed.promise, verifier.verify(), told]), signal);
    } finally {
        verifier.off(VerifierEvent.ShowSas, show);
    }
}

/**
 * Compares emojis with the device that answers a request this browser sent. Whoever sent the request also cancels it
 * if this rejects, which it does in words for the person.
 *
 * `told` resolves once the other device has been sent this browser's word that it is done. The library can finish
 * before that, but the other device signs this browser only after it.
 */
export async function compareWithPeer(
    req: VerificationRequest,
    compare: CompareEmoji,
    told: Promise<void>,
    closed: AbortSignal,
): Promise<void> {
    const expired = req.timeout === null ? undefined : AbortSignal.timeout(req.timeout);
    try {
        await exchange(req, compare, told, expired ? AbortSignal.any([closed, expired]) : closed);
    } catch (e) {
        if (e instanceof Told) throw e;
        throw new Error(expired?.aborted ? EXPIRED : STOPPED, { cause: e });
    }
}
