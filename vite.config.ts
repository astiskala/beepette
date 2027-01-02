/**
 * @file Builds the app: its security policy, the headers it is served with, its files for offline use, and the settings
 * for the unit tests.
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import emoji from "emojibase-data/en/compact.json" with { type: "json" };
import type { Plugin, Rolldown } from "vite";
import { defineConfig } from "vitest/config";

const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { version: string; repository: { url: string } };

/**
 * The commit that is being built, if it is known. Source archives may have no Git history. An environment value only
 * counts if it looks like a commit, since it ends up in a link.
 */
function revision(): string | null {
    try {
        return execFileSync("git", ["rev-parse", "--verify", "HEAD"], {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
        }).trim();
    } catch {
        const sha = process.env.CF_PAGES_COMMIT_SHA ?? process.env.GITHUB_SHA;
        return sha && /^[a-f0-9]{40}$/.test(sha) ? sha : null;
    }
}

// Only the hosted build opts into Cloudflare's versioned beacon. Reports use the same origin.
const analytics = process.env.BEEPETTE_CLOUDFLARE_ANALYTICS === "1";
const beacon = "https://static.cloudflareinsights.com/beacon.min.js";
const scripts = ["script-src 'self' 'wasm-unsafe-eval'", ...(analytics ? [beacon, `${beacon}/`] : [])].join(" ");

const BEEPER = "https://matrix.beeper.com";
const HOMESERVER = process.env.BEEPETTE_HOMESERVER ?? BEEPER;
/** Where Beeper's server sends the app for files. */
const BEEPER_MEDIA = [
    // Beeper's own storage account. It keeps files in several buckets there, and adds more over time.
    "https://*.63a13c95efabf27036cee0f37386b781.r2.cloudflarestorage.com",
    "https://s3.eu-central-1.wasabisys.com",
    // Beeper's own names for storage, one for each region and purpose. It adds these over time too.
    "https://*.media.beeper.com",
];
/** The key for KLIPY's GIF search. Everyone who opens the page can read it. Without one there is no GIF search. */
const KLIPY_KEY = process.env.BEEPETTE_KLIPY_KEY ?? "";
if (!/^[\w-]*$/.test(KLIPY_KEY)) throw new Error("BEEPETTE_KLIPY_KEY isn't a key");
/** Where KLIPY keeps the GIFs, from https://docs.klipy.com/network-requirements. */
const GIFS = KLIPY_KEY ? ["static", "static1", "static2"].map((name) => `https://${name}.klipy.com`) : [];
const CONNECT = [
    "'self'",
    HOMESERVER,
    ...(HOMESERVER === BEEPER ? BEEPER_MEDIA : []),
    ...(KLIPY_KEY ? ["https://api.klipy.com", ...GIFS] : []),
].join(" ");

/** The content security policy, which the build writes into the page. */
const policy = [
    "default-src 'none'",
    scripts,
    "style-src 'self'",
    ["img-src 'self' blob: data:", ...GIFS].join(" "),
    "media-src blob:",
    "worker-src 'self'",
    "manifest-src 'self'",
    `connect-src ${CONNECT}`,
    "base-uri 'none'",
    "form-action 'none'",
].join("; ");
const sha = revision();
const release = process.env.BEEPETTE_MONITORING === "1" && HOMESERVER === BEEPER ? sha?.slice(0, 8) : undefined;

/** What a policy in the page itself can't say. Any other server for the built app must send these too. */
const HEADERS = {
    "Content-Security-Policy": "frame-ancestors 'none'",
    "Cross-Origin-Opener-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), display-capture=(), payment=(), usb=(), geolocation=(self), microphone=(self)",
};

/**
 * Writes Cloudflare's file of headers: those above, which files can outlive a deploy, and which stylesheet the browser
 * will need first.
 */
function assetHeaders(files: string[]): string {
    const rules = Object.entries(HEADERS).map(([name, value]) => `  ${name}: ${value}`);
    const transform = analytics ? "" : "no-transform, ";
    const hints = files
        .filter((file) => /^assets\/index-[\w-]+\.css$/.test(file))
        .map((file) => `  Link: </${file}>; rel=preload; as=style; crossorigin`);
    return [
        "/*",
        ...rules,
        "/",
        `  Cache-Control: public, ${transform}max-age=0, must-revalidate`,
        ...hints,
        ...(release
            ? [
                  `  Reporting-Endpoints: faults="https://beepette.app/_reports/csp/${release}"`,
                  `  Content-Security-Policy: ${policy}; frame-ancestors 'none'; report-to faults; report-uri /_reports/csp/${release}`,
              ]
            : []),
        "/sw.js",
        "  Cache-Control: no-cache",
        "/assets/*",
        "  Cache-Control: public, max-age=31536000, immutable",
        "",
    ].join("\n");
}

/** Follows the emitted imports, counting a shared file only once. */
function scriptsFor(bundle: Rolldown.OutputBundle, entries: string[], dynamic = false): Set<string> {
    const files = new Set<string>();
    for (const path of entries) {
        const entry = Object.values(bundle).find((f) => f.type === "chunk" && f.facadeModuleId?.endsWith(`/${path}`));
        if (!entry) throw new Error(`Missing entry ${path}`);
        files.add(entry.fileName);
    }
    for (const name of files) {
        const file = bundle[name];
        if (file?.type !== "chunk") throw new Error(`Missing script ${name}`);
        for (const dep of file.imports) files.add(dep);
        if (dynamic) for (const dep of file.dynamicImports) files.add(dep);
    }
    return files;
}

/** Checks actual minified bytes, including workers. Splitting a file cannot evade the budgets for a whole page. */
function checkSize(bundle: Rolldown.OutputBundle, names: Set<string>, label: string, limit: number): void {
    let total = 0;
    for (const name of names) {
        const file = bundle[name];
        if (!file) throw new Error(`Missing file ${name}`);
        const bytes = Buffer.byteLength(file.type === "chunk" ? file.code : file.source);
        if (name.endsWith(".js") && bytes > 500_000) throw new Error(`${name} exceeds 500 kB (${bytes} bytes)`);
        total += bytes;
    }
    if (total > limit) throw new Error(`${label} over budget (${total} bytes, limit ${limit})`);
}

/** Only a live account needs the SDK, its WASM and the search worker. */
function liveFiles(bundle: Rolldown.OutputBundle, built: string[]): string[] {
    const start = scriptsFor(bundle, ["index.html", "src/ui/Start.tsx", "src/matrix/app.ts"]);
    const demo = scriptsFor(bundle, ["index.html", "src/demo/demo.ts", "src/ui/App.tsx"]);
    checkSize(bundle, start, "Sign-in scripts", 310_000);
    checkSize(bundle, demo, "Demo scripts", 860_000);
    const inbox = ["src/matrix/session.ts", "matrix-js-sdk/lib/rust-crypto/index.js", "src/ui/App.tsx"];
    checkSize(bundle, new Set([...start, ...scriptsFor(bundle, inbox)]), "Inbox scripts", 1_600_000);
    checkSize(bundle, new Set(built), "All assets", 7_200_000);
    const shared = new Set([...start, ...demo, ...scriptsFor(bundle, ["src/ui/App.tsx"], true)]);
    return built.filter((name) => !shared.has(name) && (name.endsWith(".js") || name.endsWith(".wasm")));
}

/**
 * Gives the service worker the list of files to keep for offline use. Social previews and crawler instructions are only
 * for other clients.
 */
const offline = (): Plugin => ({
    name: "offline",
    apply: "build",
    buildStart() {
        this.emitFile({ type: "chunk", id: "src/sw.ts", fileName: "sw.js" });
    },
    // The page is written last, and it names the other files.
    generateBundle: {
        order: "post",
        handler(_, bundle) {
            const worker = bundle["sw.js"];
            if (worker?.type !== "chunk") throw new Error("The service worker wasn't built");
            const hash = createHash("sha256");
            const still = readdirSync("public").filter((name) => name !== "preview.png" && name !== "robots.txt");
            for (const name of still) hash.update(readFileSync(`public/${name}`));
            const built = Object.keys(bundle).filter((name) => name !== "sw.js" && name !== "index.html");
            const live = liveFiles(bundle, built);
            const base = built.filter((name) => !live.includes(name));
            checkSize(bundle, new Set(base), "Offline demo", 1_500_000);
            const page = bundle["index.html"];
            hash.update(built.join())
                .update(page?.type === "asset" ? page.source : "")
                .update(worker.code);
            worker.code = worker.code
                .replaceAll("__LIVE__", () => JSON.stringify(live.map((name) => `/${name}`)))
                .replaceAll("__FILES__", () => JSON.stringify(["/", ...[...base, ...still].map((name) => `/${name}`)]))
                .replaceAll("__VERSION__", () => JSON.stringify(hash.digest("hex").slice(0, 12)));
            // Cloudflare reads this file at deploy time. It has no public URL for the offline cache.
            this.emitFile({ type: "asset", fileName: "_headers", source: assetHeaders(built) });
        },
    },
});

/** Ship just the ordered choices, search words and tone variants the picker uses. */
const picker: Plugin = {
    name: "emoji-picker",
    enforce: "pre",
    resolveId(id) {
        return id === "emojibase-data/en/compact.json?picker" ? "\0emoji-compact" : undefined;
    },
    load(id) {
        if (id !== "\0emoji-compact") return;
        const choices = emoji
            .filter((e) => e.order !== undefined)
            .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
            .map(({ unicode, label, tags, skins }) => ({
                unicode,
                label,
                words: `${label} ${tags?.join(" ") ?? ""}`.toLowerCase(),
                skins: skins?.map((s) => s.unicode),
            }));
        return `export default JSON.parse(${JSON.stringify(JSON.stringify(choices))})`;
    },
};

/** What the client of matrix-js-sdk imports for calls and the experimental kind of sync. */
const CALLS =
    /^\.\/(?:webrtc\/(?:call|callEventHandler|groupCall|groupCallEventHandler|mediaHandler)|matrixrtc\/(?:MatrixRTCSessionManager|types)|sliding-sync-sdk|rtcTransportsCachedValue)\.js$/;
/** Packages that matrix-js-sdk needs little of, with what stands in for each. */
const LEAN: Record<string, string> = {
    "matrix-events-sdk": "events",
    re2js: "globs",
    unhomoglyph: "lookalikes",
};

/** Code that must not reach the app again, whatever brings it: what is left out above, and what only that needs. */
const UNWANTED =
    /\/node_modules\/(?:matrix-events-sdk|matrix-js-sdk\/lib\/(?:matrixrtc|webrtc)|matrix-widget-api|re2js|sdp-transform|unhomoglyph)\/.+/;

/**
 * Leaves out what matrix-js-sdk brings along for features that Beepette doesn't have. It can't be told to, so the
 * files in `src/matrix/lean` take the place of those parts. If a new version needs more of one, the build fails.
 */
const lean: Plugin = {
    name: "lean-sdk",
    enforce: "pre",
    resolveId(id, importer) {
        if (!importer?.includes("/matrix-js-sdk/lib/")) return undefined;
        const calls = importer.endsWith("/matrix-js-sdk/lib/client.js") && CALLS.test(id);
        const name = calls ? "calls" : LEAN[id];
        return name && resolve(`src/matrix/lean/${name}.ts`);
    },
    generateBundle(_, bundle) {
        for (const file of Object.values(bundle)) {
            if (file.type !== "chunk") continue;
            const back = Object.keys(file.modules).find((id) => UNWANTED.test(id) && file.modules[id]?.renderedLength);
            if (back) throw new Error(`Unwanted code in ${file.fileName}: ${back}`);
        }
    },
};

export default defineConfig({
    // The app has one page, so any other address is a mistake and not another way in.
    appType: "mpa",
    preview: { headers: HEADERS },
    define: {
        __PROJECT__: JSON.stringify({
            version: pkg.version,
            repository: pkg.repository.url.replaceAll(/^git\+|\.git$/g, ""),
            sha,
        }),
        __REPORT_PATH__: JSON.stringify(release ? `/_reports/app/${release}` : null),
        __HOMESERVER__: JSON.stringify(HOMESERVER),
        __KLIPY_KEY__: JSON.stringify(KLIPY_KEY),
    },
    optimizeDeps: { exclude: ["@matrix-org/matrix-sdk-crypto-wasm"] },
    // The browser entry publishes every export on window. The ESM entry keeps the single-SDK guard and lets
    // unused exports drop out. Beepette only uses Rust crypto, never the browser entry's legacy store.
    resolve: { alias: [{ find: /^matrix-js-sdk$/, replacement: "matrix-js-sdk/lib/index.js" }] },
    build: {
        target: "es2024",
        rolldownOptions: {
            // The library doesn't say so, but importing one of its files changes nothing elsewhere. What it exports and
            // nobody uses then stays out, such as its code for widgets.
            treeshake: { moduleSideEffects: [{ test: /\/matrix-js-sdk\/lib\//, sideEffects: false }] },
            output: {
                codeSplitting: {
                    includeDependenciesRecursively: false,
                    groups: [
                        // Apart from the page's own code, so that a new version of that isn't a new download of React.
                        { name: "react", test: /node_modules\/(?:react|react-dom|scheduler)\// },
                        {
                            name: "matrix-http",
                            test: /node_modules\/matrix-js-sdk\/lib\/(?:http-api|oauth|autodiscovery|pushprocessor|crypto\/store)\b/,
                            includeDependenciesRecursively: true,
                        },
                        { name: "crypto", test: /node_modules\/@matrix-org\/matrix-sdk-crypto-wasm\// },
                        {
                            name: "controls",
                            test: /node_modules\/(?:@base-ui|@floating-ui|@tanstack|use-sync-external-store)\//,
                        },
                    ],
                },
            },
        },
    },
    plugins: [
        react(),
        picker,
        lean,
        tailwindcss(),
        offline(),
        {
            name: "content-security-policy",
            apply: "build",
            transformIndexHtml: () => [
                {
                    tag: "meta",
                    injectTo: "head-prepend",
                    attrs: {
                        "http-equiv": "Content-Security-Policy",
                        content: policy,
                    },
                },
            ],
        },
    ],
    test: {
        include: ["src/**/*.test.ts"],
        coverage: {
            // The interface is covered by the browser tests, which this can't see.
            include: ["src/{beeper,domain,matrix,storage}/**/*.ts"],
            exclude: ["src/**/*.test.ts", "src/matrix/testing.ts"],
            thresholds: { statements: 93, branches: 87, functions: 91, lines: 95 },
        },
    },
});
