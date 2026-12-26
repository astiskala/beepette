/** Only fault categories cross the reporting boundary. Never pass an exception or a user value. */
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

/** Installed only by a hosted page. Local clients and tests have no reporter. */
export function observeFaults(next: (kind: Fault) => void): void {
    listener = next;
}

/** Reporting failures must never affect sending, saving or the error being handled. */
export function fault(kind: Fault): void {
    try {
        listener?.(kind);
    } catch {
        // Diagnostics are best effort.
    }
}
