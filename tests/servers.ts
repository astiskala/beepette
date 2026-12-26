import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import type { PlaywrightTestConfig } from "@playwright/test";

/**
 * Every run starts servers of its own on free ports, so it never meets a program that was already there. The ports are
 * chosen once, and the workers of a run inherit them.
 */
const PICK = `const n = require("net"); const all = Array.from({ length: Number(process.argv[1]) }, () => n.createServer().listen(0, "127.0.0.1"));
Promise.all(all.map((s) => new Promise((r) => s.on("listening", r)))).then(() => { console.log(all.map((s) => s.address().port).join()); all.forEach((s) => s.close()); });`;

/** How many Matrix test files run side by side. Each needs an app that knows its own proxy. */
export const LANES = 3;
const COUNT = 2 + LANES * 2;

process.env.BEEPETTE_TEST_PORTS ??= execFileSync(process.execPath, ["-e", PICK, String(COUNT)], { encoding: "utf8" });
const [demo = 0, matrix = 0, ...rest] = process.env.BEEPETTE_TEST_PORTS.trim().split(",").map(Number);
const on = (port: number): string => `http://127.0.0.1:${port}`;

const lane = Number(process.env.TEST_PARALLEL_INDEX ?? 0) % LANES;
const appPort = (i: number) => rest[i] ?? 0;
const proxyPort = (i: number) => rest[LANES + i] ?? 0;

export const DEMO = on(demo);
export const SYNAPSE = on(matrix);
/** The app and the proxy of the worker that asks. */
export const APP = on(appPort(lane));
export const PROXY_PORT = proxyPort(lane);

const CACHE = "node_modules/.cache/tests";
const built = (port: number) => `${CACHE}/${port}`;

type Server = Exclude<PlaywrightTestConfig["webServer"], readonly unknown[] | undefined>;

/** Builds the app for one address and serves it with the policy that a real build has. */
function app(port: number, env: Record<string, string> = {}): Server {
    // Run directly, because a server started through npx can outlive the tests.
    const vite = `"${process.execPath}" "${createRequire(import.meta.url)
        .resolve("vite/package.json")
        .replace("package.json", "bin/vite.js")}"`;
    const out = `--outDir ${built(port)} --logLevel error`;
    return {
        command: `${vite} build ${out} && exec ${vite} preview --bypass-lock ${out} --host 127.0.0.1 --port ${port} --strictPort`,
        env,
        url: on(port),
        reuseExistingServer: false,
        timeout: 120_000,
    };
}

export const demoServers = (): Server[] => [app(demo)];
export const matrixServers = (): Server[] => [
    {
        command: "sh tests/matrix/synapse.sh",
        env: { SYNAPSE_PORT: String(matrix), SYNAPSE_DIR: built(matrix) },
        url: `${SYNAPSE}/_matrix/client/versions`,
        timeout: 240_000,
        reuseExistingServer: false,
    },
    ...Array.from({ length: LANES }, (_, i) => app(appPort(i), { BEEPETTE_HOMESERVER: on(proxyPort(i)) })),
];

/** Nothing is tested unless the page has the policy it will really be served with. */
export async function checkPolicy(address: string): Promise<void> {
    const page = await (await fetch(address)).text();
    if (!page.includes("Content-Security-Policy"))
        throw new Error("The page under test has no content security policy.");
    // Vite preview does not apply the Workers _headers file.
    const dir = built(Number(new URL(address).port));
    const headers = readFileSync(`${dir}/_headers`, "utf8");
    if (process.env.BEEPETTE_MONITORING === "1") {
        const endpoint = /Reporting-Endpoints: faults="https:\/\/beepette\.app(\/_reports\/csp\/[a-f0-9]{8})"/.exec(
            headers,
        )?.[1];
        if (!endpoint || !headers.includes("report-to faults; report-uri " + endpoint))
            throw new Error("Missing CSP reports");
    } else if (headers.includes("/_reports/")) throw new Error("Reports must be opt-in");
    const css = /rel="stylesheet"[^>]*href="([^"]+)"/.exec(page)?.[1];
    if (!css || !headers.includes(`Link: <${css}>; rel=preload; as=style; crossorigin`))
        throw new Error("Early Hints must preload the page's stylesheet");
    if (
        !headers.includes("/assets/*\n  Cache-Control: public, max-age=31536000, immutable") ||
        !readdirSync(`${dir}/assets`).every((file) => /-[\w-]{8,}\.\w+$/.test(file))
    )
        throw new Error("Only versioned assets can be immutable");
    if (!headers.includes("/sw.js\n  Cache-Control: no-cache") || !headers.includes("max-age=0, must-revalidate"))
        throw new Error("The page and worker must revalidate");
    if (headers.includes("no-transform") === (process.env.BEEPETTE_CLOUDFLARE_ANALYTICS === "1"))
        throw new Error("Only the analytics build can allow Cloudflare to transform HTML");
}

export const removeBuilds = (): void => {
    for (const port of [demo, matrix, ...rest]) rmSync(built(port), { recursive: true, force: true });
};
