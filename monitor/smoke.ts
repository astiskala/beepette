import { chromium } from "@playwright/test";
import { origin, releaseOf } from "./events.ts";

/** Use a fresh, signed-out browser. Exercise only the invented inbox and never print browser data. */
export async function smoke(): Promise<void> {
    const browser = await chromium.launch({ channel: "chrome" });
    let step = "loading the demo";
    try {
        const page = await browser.newPage({ serviceWorkers: "block" });
        page.setDefaultTimeout(15000);
        let failures = 0;
        page.on("pageerror", () => failures++);
        // Keep synthetic activity out of analytics and reports, and prevent any contact with Beeper.
        await page.route("**/*", (route) => {
            const url = new URL(route.request().url());
            if (url.origin !== origin || url.pathname.startsWith("/_reports/") || url.pathname.startsWith("/cdn-cgi/"))
                return route.abort();
            return route.continue();
        });
        const response = await page.goto(origin + "/?demo", { waitUntil: "domcontentloaded" });
        if (!response?.ok() || !releaseOf(new Headers(await response.allHeaders()))) throw new Error();
        step = "opening the demo inbox";
        await page.locator('[data-chat="family"]').click();
        step = "sending in the demo";
        const box = page.getByRole("textbox", { name: /^Message / });
        await box.fill("Demo check");
        await box.press("Control+Enter");
        await page.getByRole("log").getByText("Demo check", { exact: true }).waitFor();
        if (failures) throw new Error();
    } catch {
        throw new Error("Beepette failed while " + step);
    } finally {
        await browser.close();
    }
}

/** Check outside Cloudflare so a stopped schedule cannot silently disable outage detection. */
export async function heartbeat(request: (url: string, init: RequestInit) => Promise<Response> = fetch): Promise<void> {
    const response = await request(origin + "/_reports/health", {
        redirect: "manual",
        signal: AbortSignal.timeout(15000),
    });
    if (response.status !== 204) throw new Error("Beepette monitoring heartbeat missing or unhealthy");
}

if (import.meta.main) {
    await smoke();
    await heartbeat();
}
