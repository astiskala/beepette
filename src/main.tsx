/**
 * @file Starts the page: the demo if the address asks for it, and otherwise the app with the person's account. Each
 * loads only its own code.
 */

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./ui/app.css";
import { fitManifest } from "./ui/install.ts";
import { monitor, offlineFailed } from "./ui/health.ts";
import { fitKeyboard } from "./ui/keyboard.ts";
import { fitLook } from "./ui/look.ts";

declare const __HOMESERVER__: string;
monitor();
fitLook();
fitKeyboard();
fitManifest();
const element = document.getElementById("root");
if (!element) throw new Error("The page has no root element");
const root = createRoot(element);

const inbox = Promise.withResolvers<undefined>();
const demo = new URLSearchParams(location.search).get("demo");
if (demo !== null) {
    const [{ DemoSource }, { App }] = await Promise.all([import("./demo/demo.ts"), import("./ui/App.tsx")]);
    root.render(
        <StrictMode>
            <App source={new DemoSource(undefined, undefined, demo)} />
        </StrictMode>,
    );
} else {
    const [{ MatrixSession }, { Start }] = await Promise.all([import("./matrix/app.ts"), import("./ui/Start.tsx")]);
    root.render(
        <StrictMode>
            <Start session={new MatrixSession(__HOMESERVER__, inbox.promise)} ready={() => inbox.resolve(undefined)} />
        </StrictMode>,
    );
}

// Without it the app only needs a connection to open.
if (import.meta.env.PROD && "serviceWorker" in navigator) {
    navigator.serviceWorker
        .register("/sw.js")
        .then(async (registration) => {
            if (demo !== null) return;
            await inbox.promise;
            // A new version may be waiting for this tab to close, or be found later. Each needs to work offline.
            registration.addEventListener("updatefound", () => registration.installing?.postMessage("keep-live"));
            const active = (await navigator.serviceWorker.ready).active;
            active?.postMessage("keep-live");
            (registration.installing ?? registration.waiting)?.postMessage("keep-live");
        })
        .catch(offlineFailed);
}
