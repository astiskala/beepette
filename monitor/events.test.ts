import assert from "node:assert/strict";
import test from "node:test";
import { heartbeat } from "./smoke.ts";
import { fresh, learn, limitKey, origin, parse, probe, record, releaseOf, take, type Counters } from "./events.ts";

const post = (type: string, body: string, resource = "csp", from = origin) =>
    new Request(`${origin}/_reports/${resource}/0123abcd`, {
        method: "POST",
        headers: { "Content-Type": type, origin: from, "user-agent": "Synthetic Windows Firefox/132.1" },
        body,
    });
const app = (body: string, from?: string) => parse(post("text/plain;charset=UTF-8", body, "app", from));
const report = (blocked: string, more = {}) => ({
    type: "csp-violation",
    url: `${origin}/?private`,
    body: { blockedURL: blocked, effectiveDirective: "connect-src", sample: "never transmit", ...more },
});
const reports = (...items: unknown[]) => parse(post("application/reports+json", JSON.stringify(items)));
const state = (): Counters => ({ groups: {}, pending: [], releases: ["0123abcd"] });
const fault = (kind: string, release = "0123abcd") => ({ kind, release, browser: "Firefox 132", os: "Windows" });

test("accepts only fixed same-origin fault codes, with no attached payload", async () => {
    assert.deepEqual(await app("crypto"), [
        { kind: "crypto", release: "0123abcd", browser: "Firefox 132", os: "Windows" },
    ]);
    for (const bad of ["site-down", "crypto\nsecret", "x".repeat(17000), "__proto__"]) {
        assert.deepEqual(await app(bad), []);
    }
    assert.deepEqual(await app("script", "https://outside.invalid"), []);
    assert.deepEqual(await parse(post("text/plain", "script", "csp")), []);
    assert.deepEqual(await parse(new Request(`${origin}/`)), []);
});

test("discards URLs, code, samples and extension noise from both CSP formats", async () => {
    const one = report("https://private.invalid/key?secret");
    const batch = await reports(
        one,
        one,
        report("chrome-extension://extension/"),
        report("https://another.invalid", { disposition: "report" }),
    );
    assert.deepEqual(batch, [
        { kind: "connect-src/external", release: "0123abcd", browser: "Firefox 132", os: "Windows" },
    ]);
    const legacy = {
        "csp-report": {
            "effective-directive": "script-src",
            "blocked-uri": "inline",
            "document-uri": `${origin}/?private`,
            "script-sample": "sensitive",
        },
    };
    const event = await parse(post("application/csp-report", JSON.stringify(legacy)));
    assert.equal(event[0]?.kind, "script-src/inline");
    assert.deepEqual(await reports({ ...one, url: "https://other.invalid" }), []);
    assert.deepEqual(await reports(report("inline", { effectiveDirective: "private" })), []);
    assert.equal((await reports(report("https://matrix.beeper.com/secret")))[0]?.kind, "connect-src/homeserver");
});

test("urgent, repeated and expired faults have separate thresholds and cooldowns", () => {
    const s = state();
    const add = (kind: string, t: number) => record(s, fault(kind), t * 60000);
    add("script-src-elem/external", 0);
    add("script-src-elem/external", 1);
    assert.equal(s.pending.length, 1);
    add("delivery", 0);
    add("delivery", 11);
    assert.equal(s.pending.length, 1);
    add("delivery", 12);
    for (let i = 0; i < 4; i++) add("service-worker", i);
    assert.equal(s.pending.length, 2);
    add("service-worker", 5);
    add("script-src-elem/external", 361);
    assert.equal(s.pending.length, 4);
});

test("two failed probes page once, then send recovery and only non-empty daily summaries", () => {
    const s = state();
    probe(s, false, 0);
    assert.equal(s.pending.length, 0);
    probe(s, false, 300000);
    probe(s, false, 600000);
    assert.equal(s.outages?.length, 1);
    probe(s, true, 900000);
    probe(s, true, 1200000);
    assert.match(s.outages[1] ?? "", /recovered/);
    record(s, fault("render"), 1500000);
    assert.match(take(s)[0] ?? "", /^render/);
    probe(s, true, 86400000);
    probe(s, true, 172800000);
    assert.equal(s.outages.length, 2);
    assert.equal(s.pending.length, 1);
    assert.match(s.pending[0] ?? "", /1 x render/);
});

test("counts only builds that the site has served, and mentions the rest once a day", () => {
    const s: Counters = { groups: {}, pending: [] };
    probe(s, true, 0);
    record(s, fault("script-src/inline"), 0);
    assert.deepEqual([s.groups, s.pending], [{}, []]);
    const headers = new Headers({ "Reporting-Endpoints": `faults="${origin}/_reports/csp/0123abcd"` });
    learn(s, releaseOf(headers));
    learn(s, releaseOf(new Headers()));
    assert.deepEqual(s.releases, ["0123abcd"]);
    record(s, fault("script-src/inline"), 1);
    assert.equal(s.pending.length, 1);
    probe(s, true, 86400000);
    assert.match(s.pending[1] ?? "", /1 x script-src\/inline.*\n1 x ignored/);
    for (let i = 0; i < 9; i++) learn(s, `0000000${i}`);
    assert.equal(s.releases.length, 8);
    assert.ok(!s.releases.includes("0123abcd"));
});

test("blocked inline styles wait for the daily summary, and nothing else does", () => {
    const s = state();
    const add = (kind: string) => {
        for (let i = 0; i < 20; i++) record(s, fault(kind), i);
    };
    probe(s, true, 0);
    for (const kind of ["style-src/inline", "style-src-elem/inline", "style-src-attr/inline"]) add(kind);
    assert.deepEqual(s.pending, []);
    for (const kind of ["style-src-elem/external", "script-src-elem/inline", "img-src/external"]) {
        s.pending = [];
        add(kind);
        assert.ok(s.pending[0]?.startsWith(kind));
    }
    s.pending = [];
    probe(s, true, 86400000);
    assert.match(s.pending[0] ?? "", /20 x style-src-elem\/inline/);
});

test("a forged report can't silence a real fault", () => {
    const s = state();
    learn(s, "4567cdef");
    const add = (release: string, times: number, t: number) => {
        for (let i = 0; i < times; i++) record(s, fault("script-src/inline", release), t);
    };
    add("0123abcd", 1, 0);
    add("0123abcd", 9, 1);
    assert.equal(s.pending.length, 1);
    add("0123abcd", 1, 2);
    assert.match(s.pending[1] ?? "", /10 more/);
    add("0123abcd", 89, 3);
    assert.equal(s.pending.length, 2);
    add("0123abcd", 1, 4);
    assert.match(s.pending[2] ?? "", /100 more/);
    add("4567cdef", 1, 5);
    assert.match(s.pending[3] ?? "", /4567cdef/);
});

test("a flood of one kind can't crowd out the other, and no alert is lost", () => {
    const many = (kind: string) => Array.from({ length: 50 }, (_, i) => `${kind}/${i}`);
    for (const { flood, real } of [
        { flood: many("img-src"), real: "script-src/inline" },
        { flood: many("script-src"), real: "startup" },
    ]) {
        const s = state();
        s.pending = [...flood, real];
        const parts = [take(s), take(s), take(s)];
        assert.deepEqual(
            parts.map((x) => x.length),
            [20, 20, 11],
        );
        assert.ok(parts[0]?.includes(real));
        assert.deepEqual(parts.flat().sort(), [...flood, real].sort());
        assert.deepEqual(s.pending, []);

        const day = state();
        probe(day, true, 0);
        for (const kind of [...flood, ...flood, real]) record(day, fault(kind), 0);
        day.pending = [];
        probe(day, true, 86400000);
        assert.ok(day.pending[0]?.includes(`1 x ${real}`));
        assert.match(day.pending[0] ?? "", /and 31 more categories$/);
    }
});

test("critical application faults alert once immediately and retryable faults need a cluster", () => {
    for (const { kinds, count } of [
        { kinds: ["storage", "startup", "crypto", "import", "render"], count: 1 },
        { kinds: ["delivery", "script", "rejection"], count: 2 },
        { kinds: ["sync"], count: 3 },
        { kinds: ["service-worker"], count: 5 },
    ]) {
        for (const kind of kinds) {
            const s = state();
            for (let i = 1; i <= count + 1; i++) {
                record(s, fault(kind), i);
                assert.equal(s.pending.length, i >= count ? 1 : 0, kind);
            }
        }
    }
});

test("policy reports and application faults have separate limits shared across releases", () => {
    const a = post("text/plain", "storage", "app");
    const c = post("application/csp-report", "{}");
    assert.notEqual(limitKey(a), limitKey(c));
    assert.equal(limitKey(a), limitKey(new Request(`${origin}/_reports/app/ffffffff`)));
    a.headers.set("cf-connecting-ip", "192.0.2.1");
    assert.notEqual(limitKey(a), limitKey(new Request(`${origin}/_reports/app/ffffffff`)));
});

test("reports cannot refresh a missing or stale heartbeat or mask a confirmed outage", () => {
    const s = state();
    assert.equal(fresh(undefined, 0), false);
    assert.equal(fresh(s, 0), false);
    probe(s, true, 0);
    record(s, fault("render"), 899999);
    assert.equal(fresh(s, 899999), true);
    assert.equal(fresh(s, 900000), false);
    probe(s, false, 900000);
    probe(s, false, 1200000);
    assert.equal(fresh(s, 1200000), false);
    probe(s, true, 1500000);
    assert.equal(fresh(s, 1500000), true);
});

test("the external check rejects redirects, stale probes and a fallback app page", async () => {
    await heartbeat((url, options) => {
        assert.equal(url, `${origin}/_reports/health`);
        assert.equal(options.redirect, "manual");
        return Promise.resolve(new Response(null, { status: 204 }));
    });
    for (const status of [200, 302, 503]) {
        await assert.rejects(
            heartbeat(() => Promise.resolve(new Response(null, { status }))),
            /heartbeat/,
        );
    }
});

test("classifies blocked connections without storing paths, query strings or policy text", async () => {
    for (const [url, category] of [
        ["https://matrix.beeper.com", "origin-only"],
        ["http://matrix.beeper.com", "unexpected-origin"],
        ["https://matrix.beeper.com/_matrix/client/v3/sync?since=secret", "sync"],
        ["https://matrix.beeper.com/_matrix/client/v1/media/download/secret", "media"],
        ["https://matrix.beeper.com/_matrix/client/v3/rooms/secret", "client"],
    ] as const) {
        const batch = await reports(report(url, { originalPolicy: "connect-src https://matrix.beeper.com secret" }));
        assert.equal(batch[0]?.connection, category);
        assert.equal(batch[0].policy, "listed");
        assert.ok(!JSON.stringify(batch).includes("secret"));
    }
});
