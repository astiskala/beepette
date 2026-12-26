// This is the entire vocabulary that can leave the request handler. Never copy a URL, error or sample.
const app = new Set([
    "startup",
    "import",
    "script",
    "rejection",
    "render",
    "storage",
    "crypto",
    "sync",
    "delivery",
    "service-worker",
]);
const directives = new Set([
    "script-src",
    "script-src-elem",
    "script-src-attr",
    "style-src",
    "style-src-elem",
    "style-src-attr",
    "img-src",
    "media-src",
    "font-src",
    "connect-src",
    "worker-src",
    "manifest-src",
    "frame-src",
    "frame-ancestors",
    "object-src",
    "base-uri",
    "form-action",
    "default-src",
]);
export const origin = "https://beepette.app";

function destination(value) {
    if (typeof value !== "string") return null;
    if (["inline", "eval", "wasm-eval", "data", "blob", "self"].includes(value)) return value;
    try {
        const u = new URL(value);
        if (u.protocol === "blob:" || u.protocol === "data:") return u.protocol.slice(0, -1);
        if (!["https:", "http:", "wss:", "ws:"].includes(u.protocol)) return null;
        if (u.origin === origin) return "self";
        if (u.hostname === "static.cloudflareinsights.com") return "analytics";
        if (u.hostname === "matrix.beeper.com") return "homeserver";
        if (u.hostname.endsWith(".beeper.com")) return "beeper";
        if (u.hostname.endsWith(".r2.cloudflarestorage.com")) return "r2";
        if (u.hostname.endsWith(".wasabisys.com")) return "wasabi";
        return "external";
    } catch {
        return null;
    }
}

function csp(item) {
    const body = item?.["csp-report"] ?? (item?.type === "csp-violation" ? item.body : null);
    if (!body || body.disposition === "report") return null;
    const doc = body.documentURL ?? body["document-uri"] ?? item.url;
    try {
        if (new URL(doc).origin !== origin) return null;
    } catch {
        return null;
    }
    const directive = body.effectiveDirective ?? body["effective-directive"];
    const target = destination(body.blockedURL ?? body["blocked-uri"]);
    return directives.has(directive) && target ? directive + "/" + target : null;
}

function platform(ua) {
    const m = /(Edg|Firefox|Chrome|Version)\/(\d{1,3})\b/.exec(ua.replace(/^.*(?=Edg\/)/, ""));
    const browser = m ? (m[1] === "Version" ? "Safari" : m[1]) + " " + m[2] : "Other";
    const os = ["Android", "iPhone", "iPad", "Windows", "Macintosh", "Linux"].find((x) => ua.includes(x)) ?? "Other";
    return { browser, os };
}

/** Limit both the bytes read and the number of distinct events a single request can generate. */
export async function parse(request) {
    const u = new URL(request.url);
    const path = /^\/_reports\/(app|csp)\/([a-f0-9]{8})$/.exec(u.pathname);
    if (!path || u.origin !== origin || u.search || request.method !== "POST") return [];
    const type = request.headers.get("content-type")?.split(";")[0].trim();
    const internal = path[1] === "app";
    if (
        internal
            ? type !== "text/plain" || request.headers.get("origin") !== origin
            : !["application/csp-report", "application/reports+json"].includes(type)
    )
        return [];
    if (!request.body || Number(request.headers.get("content-length")) > 16384) return [];
    let data = "";
    const decoder = new TextDecoder();
    let bytes = 0;
    for await (const chunk of request.body) {
        bytes += chunk.byteLength;
        if (bytes > 16384) return [];
        data += decoder.decode(chunk, { stream: true });
    }
    data += decoder.decode();
    let keys;
    if (internal) keys = app.has(data) ? [data] : [];
    else {
        const value = JSON.parse(data);
        keys = [...new Set((Array.isArray(value) ? value.slice(0, 8) : [value]).map(csp).filter(Boolean))];
    }
    const info = platform(request.headers.get("user-agent") ?? "");
    return keys.map((kind) => ({ kind, release: path[2], ...info }));
}

const minute = 60000;
const day = 1440 * minute;

/** Keep bounded per-category counters, never per visitor. Trusted probes are separate from public reports. */
export function record(state, event, now) {
    const { kind, release, browser, os } = event;
    const entry = (state.groups[kind] ??= { recent: [], last: null, total: 0 });
    entry.total++;
    entry.detail = [kind, release, browser, os].filter(Boolean).join(" | ");
    entry.recent = entry.recent.filter((t) => t > now - 10 * minute).slice(-4);
    entry.recent.push(now);
    const threshold = kind.startsWith("script-src")
        ? 1
        : ["startup", "crypto", "import"].includes(kind)
          ? 2
          : ["delivery", "sync"].includes(kind)
            ? 3
            : 5;
    if (entry.recent.length < threshold || (entry.last !== null && now - entry.last < 6 * 60 * minute)) return;
    entry.last = now;
    state.pending.push(entry.detail + " | " + entry.recent.length + " in 10 min");
}

/** A daily summary only when there was activity. The five-minute probe detects outages and recovery. */
export function probe(state, healthy, now) {
    const today = Math.floor(now / day);
    state.day ??= today;
    if (today > state.day) {
        const counts = Object.values(state.groups)
            .filter((x) => x.total)
            .sort((a, b) => b.total - a.total);
        if (counts.length)
            state.pending.push(
                "Daily summary (UTC), counts with last observed build and platform:\n" +
                    counts.map((x) => x.total + " x " + x.detail).join("\n"),
            );
        for (const [key, x] of Object.entries(state.groups)) {
            if (!x.recent.some((t) => t > now - 10 * minute) && (x.last === null || now - x.last > 6 * 60 * minute))
                delete state.groups[key];
            else x.total = 0;
        }
        state.day = today;
    }
    state.failures = healthy ? 0 : (state.failures ?? 0) + 1;
    if (state.failures >= 2 && !state.down) {
        state.down = true;
        state.pending.push("Site check failed twice. Check the homepage, security policy and entry bundle.");
    } else if (healthy && state.down) {
        state.down = false;
        state.pending.push("Site recovered. The homepage and entry bundle are available.");
    }
}
