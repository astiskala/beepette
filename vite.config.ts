/**
 * @file Builds the app: its security policy, the headers it is served with, its files for offline use, and the settings
 * for the unit tests.
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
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
const CONNECT = ["'self'", HOMESERVER, ...(HOMESERVER === BEEPER ? BEEPER_MEDIA : [])].join(" ");

/** The content security policy, which the build writes into the page. */
const policy = [
    "default-src 'none'",
    scripts,
    "style-src 'self'",
    "img-src 'self' blob: data:",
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
            const page = bundle["index.html"];
            hash.update(built.join())
                .update(page?.type === "asset" ? page.source : "")
                .update(worker.code);
            worker.code = worker.code
                .replaceAll("__FILES__", JSON.stringify(["/", ...[...built, ...still].map((name) => `/${name}`)]))
                .replaceAll("__VERSION__", JSON.stringify(hash.digest("hex").slice(0, 12)));
            // Cloudflare reads this file at deploy time. It has no public URL for the offline cache.
            this.emitFile({ type: "asset", fileName: "_headers", source: assetHeaders(built) });
        },
    },
});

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
    },
    optimizeDeps: { exclude: ["@matrix-org/matrix-sdk-crypto-wasm"] },
    build: { target: "es2024" },
    plugins: [
        react(),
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
