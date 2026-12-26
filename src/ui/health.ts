import { fault, observeFaults, type Fault } from "../source/health.ts";

declare const __REPORT_PATH__: string | null;

/** Never serialize browser events, SDK errors or stack traces. Drop offline reports and bursts. */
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
        if (event.filename.startsWith(location.origin + "/assets/")) fault("script");
    });
    window.addEventListener("unhandledrejection", (event: PromiseRejectionEvent) => {
        if (
            event.reason instanceof DOMException &&
            ["AbortError", "NotAllowedError", "NotFoundError"].includes(event.reason.name)
        )
            return;
        fault("rejection");
    });
    window.addEventListener("vite:preloadError", () => fault("import"));
    setTimeout(() => {
        if (document.visibilityState === "visible" && !document.getElementById("root")?.childElementCount)
            fault("startup");
    }, 30000);
}

/** The service worker is optional. Failing to install it should not interrupt the app. */
export function offlineFailed(): void {
    fault("service-worker");
}
