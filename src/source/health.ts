/**
 * @file Passes on that something went wrong, for hosted pages that report faults. Only these categories cross the
 * reporting boundary. Never pass an exception or a user value.
 */

/** The kinds of fault that can be reported. */
export type Fault =
    | "startup"
    | "import"
    | "script"
    | "rejection"
    | "render"
    | "storage"
    | "crypto"
    | "sync"
    | "delivery"
    | "service-worker";

let listener: ((kind: Fault) => void) | undefined;

/** Sets who is told about faults. Only a hosted page does this. Local clients and tests have no reporter. */
export function observeFaults(next: (kind: Fault) => void): void {
    listener = next;
}

/** Reports that something went wrong. A failure to report never affects sending, saving or the error being handled. */
export function fault(kind: Fault): void {
    try {
        listener?.(kind);
    } catch {
        // Diagnostics are best effort.
    }
}
