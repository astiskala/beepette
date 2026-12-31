/**
 * @file Reports that something went wrong on beepette.app. A report is one word for the kind of fault, and holds
 * nothing about the person or their account.
 */

import { fault, observeFaults, type Fault } from "../source/health.ts";

declare const __REPORT_PATH__: string | null;

/**
 * Starts reporting. It never passes on browser events, library errors or stack traces, and drops reports made offline
 * or in bursts.
 */
export function monitor(): void {
    const path = __REPORT_PATH__;
    if (!path || location.origin !== "https://beepette.app") return;
    const last = new Map<Fault, number>();
    observeFaults((kind) => {
        const now = Date.now();
        if (!navigator.onLine || now - (last.get(kind) ?? 0) < 30000) return;
        last.set(kind, now);
        navigator.sendBeacon(path, kind);
    });
    window.addEventListener("error", (event) => {
        if (event.filename.startsWith(`${location.origin}/assets/`)) fault("script");
    });
    window.addEventListener("unhandledrejection", (event: PromiseRejectionEvent) => {
        if (
            event.reason instanceof DOMException &&
            ["AbortError", "NotAllowedError", "NotFoundError"].includes(event.reason.name)
        ) {
            return;
        }
        fault("rejection");
    });
    window.addEventListener("vite:preloadError", () => fault("import"));
    setTimeout(() => {
        if (document.visibilityState === "visible" && !document.getElementById("root")?.childElementCount) {
            fault("startup");
        }
    }, 30000);
}

/** Reports that the service worker couldn't be installed. Beepette works without it, so nobody is interrupted. */
export function offlineFailed(): void {
    fault("service-worker");
}
