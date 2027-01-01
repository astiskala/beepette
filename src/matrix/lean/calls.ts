/**
 * @file Stands in for the parts of matrix-js-sdk that its client starts and Beepette has no use for: calls, and the
 * experimental kind of sync. `vite.config.ts` puts it in their place, under the names that the client imports.
 */

/** Something the client starts, stops or keeps, and that does nothing. */
class Absent {
    /** Has nothing to begin. */
    start(): void {
        // Nothing to begin.
    }

    /** Has nothing to end. */
    stop(): void {
        // Nothing to end.
    }
}

export {
    Absent as CallEventHandler,
    Absent as GroupCall,
    Absent as GroupCallEventHandler,
    Absent as MatrixRTCSessionManager,
    Absent as MediaHandler,
    Absent as SlidingSyncSdk,
};

/** Tells the client that there are no calls, as in a browser that can't make them. */
export const supportsMatrixCall = (): boolean => false;
/** Gives no call, as in a browser that can't make them. */
export const createNewMatrixCall = (): null => null;
/** The servers for group calls, which are never asked for. */
export const createRtcTransportsCachedValue = (): Absent => new Absent();
/** How long a group call rings, in milliseconds. */
export const RTC_NOTIFICATION_MAX_LIFETIME_MS = 0;
