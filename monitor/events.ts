/**
 * @file The rules for feature counts and faults on beepette.app: what a report may say, how reports are counted, and when they
 * cause an alert. Nothing here depends on Cloudflare.
 */

/** A report reduced to the words below. */
export interface Report {
    kind: string;
    release: string;
    browser: string;
    os: string;
    connection?: string;
    policy?: string;
}

/** How often one kind of fault was reported from one build. */
interface Group {
    recent: number[];
    /** When it last caused an alert. */
    last: number | null;
    total: number;
    detail: string;
    /** Reports since that alert, and the number that causes the next one. */
    since?: number;
    next?: number;
}

/** What the monitor keeps between requests. Records from an earlier version may lack the optional parts. */
export interface Counters {
    groups: Record<string, Group>;
    pending: string[];
    releases?: string[];
    unknown?: number;
    outages?: string[];
    failures?: number;
    down?: boolean;
    day?: number;
    checked?: number;
    /** When the next message may be sent. */
    next?: number;
}

/** Parsed JSON, whose fields can hold anything. */
type Json = Record<string, unknown>;
/** Parsed JSON as an object, if it is one. */
const obj = (value: unknown): Json | undefined =>
    typeof value === "object" && value !== null ? (value as Json) : undefined;

/**
 * The faults that the app reports. Policy reports have their own categories below.
 * Never copy a URL, error or sample.
 */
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
/** The parts of the content security policy that a browser can report as broken. */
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
/** The only site that is monitored. */
export const origin = "https://beepette.app";

/** Reduces an address that was blocked to a word for the kind of place it is. */
function destination(value: unknown): string | null {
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

/** A policy report must name a document served here. */
function ownDocument(value: unknown): boolean {
    try {
        return typeof value === "string" && new URL(value).origin === origin;
    } catch {
        return false;
    }
}

/**
 * Reduces a browser's report of something blocked to the rule and the kind of place. Null if it isn't about this site.
 */
function csp(value: unknown): Pick<Report, "kind" | "connection" | "policy"> | null {
    const item = obj(value);
    const body = obj(item?.["csp-report"] ?? (item?.type === "csp-violation" ? item.body : null));
    if (!body || body.disposition === "report") return null;
    if (!ownDocument(body.documentURL ?? body["document-uri"] ?? item?.url)) return null;
    const directive = body.effectiveDirective ?? body["effective-directive"];
    const blocked = body.blockedURL ?? body["blocked-uri"];
    const target = destination(blocked);
    if (typeof directive !== "string" || !directives.has(directive) || !target) return null;
    const kind = `${directive}/${target}`;
    if (kind !== "connect-src/homeserver" || typeof blocked !== "string") return { kind };
    return {
        kind,
        connection: connection(new URL(blocked)),
        policy: policyOf(body.originalPolicy ?? body["original-policy"]),
    };
}

/** Does the reported policy explicitly list the expected homeserver? */
function policyOf(policy: unknown): string {
    const sources =
        typeof policy === "string"
            ? policy
                  .split(";")
                  .map((rule) => rule.trim().split(/\s+/))
                  .find((rule) => rule[0] === "connect-src")
            : undefined;
    if (!sources) return "unknown";
    return sources.includes("https://matrix.beeper.com") ? "listed" : "unlisted";
}

/** Cross-origin reports often give just the origin. Never infer a route from that. */
function connection(url: URL): string {
    if (url.origin !== "https://matrix.beeper.com") return "unexpected-origin";
    if (url.pathname === "/") return "origin-only";
    if (/^\/_matrix\/client\/[^/]+\/sync$/.test(url.pathname)) return "sync";
    if (/^\/_matrix\/(?:media|client\/[^/]+\/media)\//.test(url.pathname)) return "media";
    if (url.pathname.startsWith("/_matrix/client/")) return "client";
    return "other";
}

/** The browser with its main version, and the system, from what the browser says about itself. */
function platform(ua: string): Pick<Report, "browser" | "os"> {
    const m = /(Edg|Firefox|Chrome|Version)\/(\d{1,3})\b/.exec(ua.replace(/^.*(?=Edg\/)/, ""));
    const browser = m ? `${m[1] === "Version" ? "Safari" : m[1]} ${m[2]}` : "Other";
    const os = ["Android", "iPhone", "iPad", "Windows", "Macintosh", "Linux"].find((x) => ua.includes(x)) ?? "Other";
    return { browser, os };
}

/**
 * What a request counts towards when requests are limited: its address and its kind. A burst of policy reports must
 * leave room for faults of the app from the same address, and so must feature counts.
 */
export function limitKey(request: Request): string {
    const path = new URL(request.url).pathname;
    let group = "csp";
    if (path === "/_reports/usage") group = "usage";
    else if (/^\/_reports\/app\/[a-f0-9]{8}$/.test(path)) group = "app";
    return `${group}:${request.headers.get("cf-connecting-ip") ?? "unknown"}`;
}

/**
 * Reads the reports in a request, or none if it isn't a proper one. It limits both the bytes read and the number of
 * distinct reports in one request. Throws on a policy report that isn't JSON.
 */
export async function parse(request: Request): Promise<Report[]> {
    const u = new URL(request.url);
    const [, group, release] = /^\/_reports\/(app|csp)\/([a-f0-9]{8})$/.exec(u.pathname) ?? [];
    if (!release || u.origin !== origin || u.search || request.method !== "POST") return [];
    const type = request.headers.get("content-type")?.split(";", 1)[0]?.trim() ?? "";
    const internal = group === "app";
    if (
        internal
            ? type !== "text/plain" || request.headers.get("origin") !== origin
            : !["application/csp-report", "application/reports+json"].includes(type)
    ) {
        return [];
    }
    const data = await readBody(request, 16384);
    if (!data) return [];
    const info = platform(request.headers.get("user-agent") ?? "");
    let keys: Pick<Report, "kind" | "connection" | "policy">[];
    if (internal) keys = app.has(data) ? [{ kind: data }] : [];
    else {
        const value: unknown = JSON.parse(data);
        const items: unknown[] = Array.isArray(value) ? value.slice(0, 8) : [value];
        keys = [
            ...new Map(
                items
                    .map(csp)
                    .filter((key) => key !== null)
                    .map((k) => [k.kind, k]),
            ).values(),
        ];
    }
    return keys.map((key) => ({ ...key, release, ...info }));
}

/** In milliseconds. */
const minute = 60000;
/** In milliseconds. */
const day = 1440 * minute;

/**
 * The build that the site says it serves, from the headers of its page. Unlike a report, nobody else can write this.
 */
export function releaseOf(headers: Headers): string | undefined {
    return /\/_reports\/csp\/([a-f0-9]{8})\b/.exec(headers.get("reporting-endpoints") ?? "")?.[1];
}

/** Remembers a build that the site served. Browsers keep earlier ones for offline use, so the last few still count. */
export function learn(state: Counters, release: string | undefined): void {
    state.releases ??= [];
    if (release && !state.releases.includes(release)) state.releases = [...state.releases, release].slice(-8);
}

/** Whether the site served this build recently. */
export const isKnown = (state: Pick<Counters, "releases">, release: string): boolean =>
    (state.releases ?? []).includes(release);

/** How many reports of a kind within ten minutes are worth an alert. */
function thresholdOf(kind: string): number {
    if (kind.startsWith("script-src") || ["storage", "startup", "crypto", "import", "render"].includes(kind)) return 1;
    if (["script", "rejection", "delivery"].includes(kind)) return 2;
    return kind === "sync" ? 3 : 5;
}

/**
 * Counts a report, and queues an alert if there are enough. It counts by category and build, never by visitor. A public
 * page can't hold a secret, so anyone can forge a report. Forged ones may cause an alert, but must not hide a real
 * fault: a new build starts afresh, and a growing count alerts again before the six hours are over.
 */
export function record(state: Counters, event: Report, now: number): void {
    const { kind, release, browser, os } = event;
    if (!isKnown(state, release)) {
        state.unknown = (state.unknown ?? 0) + 1;
        return;
    }
    const group = `${release} ${kind}`;
    const entry = state.groups[group] ?? { recent: [], last: null, total: 0, detail: "" };
    state.groups[group] = entry;
    entry.total++;
    entry.detail = [kind, release, browser, os, event.connection, event.policy].filter(Boolean).join(" | ");
    entry.recent = entry.recent.filter((t) => t > now - 10 * minute).slice(-4);
    entry.recent.push(now);
    // Browser extensions add styles to any page. The policy has already blocked them, so the daily summary will do.
    if (/^style-src(?:-elem|-attr)?\/inline$/.test(kind)) return;
    if (entry.last !== null && now - entry.last < 6 * 60 * minute) {
        entry.since = (entry.since ?? 0) + 1;
        if (entry.since < (entry.next ?? 10)) return;
        entry.next = entry.since * 10;
        state.pending.push(`${entry.detail} | ${entry.since} more since the first alert`);
        return;
    }
    // One broken installation may be the only report a small deployment ever receives.
    if (entry.recent.length < thresholdOf(kind)) return;
    Object.assign(entry, { last: now, since: 0, next: 10 });
    state.pending.push(`${entry.detail} | ${entry.recent.length} in 10 min`);
}

/**
 * Picks up to 20 of these for one message. Half the places are for blocked scripts and half for the rest, and either
 * takes what the other leaves, so a flood of one kind can't crowd out the other.
 */
function share<T>(items: T[], text: (item: T) => string): T[] {
    const scripts = items.filter((x) => text(x).startsWith("script-src"));
    const rest = items.filter((x) => !text(x).startsWith("script-src"));
    const n = Math.max(10, 20 - rest.length);
    const first = scripts.slice(0, n);
    return [...first, ...rest.slice(0, 20 - first.length)];
}

/** Takes the next lines to send off the queue. The others stay, so a flood can delay an alert but not drop it. */
export function take(state: Counters): string[] {
    const batch = share(state.pending, (line) => line);
    const sent = new Set(batch);
    state.pending = state.pending.filter((line) => !sent.has(line));
    return batch;
}

/**
 * Takes in the result of a check of the site. Two failures in a row cause an alert, and so does the recovery. The first
 * check of a day also queues a summary of the counts since the last one, if there were any.
 */
export function probe(state: Counters, healthy: boolean, now: number): void {
    state.checked = now;
    const today = Math.floor(now / day);
    state.day ??= today;
    if (today > state.day) {
        const counts = Object.values(state.groups)
            .filter((x) => x.total)
            .sort((a, b) => b.total - a.total);
        const lines = share(counts, (x) => x.detail).map((x) => `${x.total} x ${x.detail}`);
        if (counts.length > 20) lines.push(`and ${counts.length - 20} more categories`);
        if (state.unknown) lines.push(`${state.unknown} x ignored, from builds the site never served`);
        if (lines.length) {
            state.pending.push(`Daily summary (UTC), counts with last observed platform:\n${lines.join("\n")}`);
        }
        state.unknown = 0;
        const current = ({ recent, last }: Group) =>
            recent.some((t) => t > now - 10 * minute) || (last !== null && now - last <= 6 * 60 * minute);
        state.groups = Object.fromEntries(
            Object.entries(state.groups).flatMap(([key, x]) => (current(x) ? [[key, { ...x, total: 0 }]] : [])),
        );
        state.day = today;
    }
    state.outages ??= [];
    state.failures = healthy ? 0 : (state.failures ?? 0) + 1;
    if (state.failures >= 2 && !state.down) {
        state.down = true;
        state.outages.push("Site check failed twice. Check the homepage, security policy and entry bundle.");
    } else if (healthy && state.down) {
        state.down = false;
        state.outages.push("Site recovered. The homepage and entry bundle are available.");
    }
}

/**
 * Whether the monitor works and the site is up. Only the scheduled check can renew this, and before the first one the
 * answer is no.
 */
export function fresh(state: Counters | undefined, now: number): boolean {
    return state?.checked !== undefined && now - state.checked < 15 * minute && !state.down;
}

/** The entire vocabulary accepted by the usage counter. */
const features = new Set([
    "active",
    "search",
    "result",
    "palette",
    "settings",
    "newChat",
    "activity",
    "outbox",
    "archive",
    "thread",
    "date",
    "forward",
    "merge",
    "reactions",
    "photo",
    "details",
    "theme",
    "density",
]);

/** A feature, its uses and whether this was the tab's first use today. */
export type Count = [string, number, number];

/** Reject the whole batch on any unknown key or out-of-range value. */
export async function usage(request: Request): Promise<Count[]> {
    if (
        request.headers.get("origin") !== origin ||
        request.headers.get("content-type")?.split(";", 1)[0] !== "text/plain"
    ) {
        return [];
    }
    const raw = await readBody(request, 1024);
    if (!raw) return [];
    const batch = obj(JSON.parse(raw));
    if (!batch) return [];
    const rows: Count[] = [];
    for (const [key, pair] of Object.entries(batch)) {
        if (!features.has(key) || !Array.isArray(pair) || pair.length !== 2) return [];
        const [uses, first] = pair as unknown[];
        if (
            typeof uses !== "number" ||
            !Number.isInteger(uses) ||
            uses < 1 ||
            uses > 255 ||
            (first !== 0 && first !== 1)
        ) {
            return [];
        }
        if (key === "active" && (uses !== 1 || first !== 1)) return [];
        rows.push([key, uses, first]);
    }
    return rows;
}

/** Bounds the actual bytes even for a request without a length header. */
async function readBody(request: Request, limit: number): Promise<string | undefined> {
    if (!request.body || Number(request.headers.get("content-length")) > limit) return undefined;
    let data = "";
    const decoder = new TextDecoder();
    let bytes = 0;
    for await (const chunk of request.body as ReadableStream<Uint8Array>) {
        bytes += chunk.byteLength;
        if (bytes > limit) return undefined;
        data += decoder.decode(chunk, { stream: true });
    }
    data += decoder.decode();
    return data;
}
