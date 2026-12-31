/**
 * @file Sends fault codes and optional feature counts on beepette.app. Neither includes chat or account data.
 */

import { fault, observeFaults, type Fault } from "../source/health.ts";
import { countUsage } from "./usage.ts";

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

/** Only the hosted production build offers feature reporting, and only in a live session. */
export function offersUsage(): boolean {
    return typeof __REPORT_PATH__ === "string" && location.origin === "https://beepette.app" && !navigator.webdriver;
}

/** Hands a batch to the browser, and says whether it was taken. Nothing is kept for the next visit. */
function sendUsage(body: string): boolean {
    try {
        return navigator.onLine && navigator.sendBeacon("/_reports/usage", body);
    } catch {
        return false;
    }
}

/** Attach only while a signed-in person allows sharing. */
export function monitorUsage(): (() => void) | undefined {
    return offersUsage() ? countUsage(sendUsage) : undefined;
}
