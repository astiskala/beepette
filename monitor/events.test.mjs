import assert from "node:assert/strict";
import test from "node:test";
import { origin, parse, record, probe } from "./events.mjs";

const post = (type, body, resource = "csp", from = origin) =>
    new Request(origin + "/_reports/" + resource + "/0123abcd", {
        method: "POST",
        headers: { "Content-Type": type, origin: from, "user-agent": "Synthetic Windows Firefox/132.1" },
        body,
    });
const app = (body, from) => parse(post("text/plain;charset=UTF-8", body, "app", from));
const report = (blocked, more = {}) => ({
    type: "csp-violation",
    url: origin + "/?private",
    body: { blockedURL: blocked, effectiveDirective: "connect-src", sample: "never transmit", ...more },
});
const reports = (...items) => parse(post("application/reports+json", JSON.stringify(items)));
const state = () => ({ groups: {}, pending: [] });

test("accepts only fixed same-origin fault codes, with no attached payload", async () => {
    assert.deepEqual(await app("crypto"), [
        { kind: "crypto", release: "0123abcd", browser: "Firefox 132", os: "Windows" },
    ]);
    for (const bad of ["site-down", "crypto\nsecret", "x".repeat(17000), "__proto__"])
        assert.deepEqual(await app(bad), []);
    assert.deepEqual(await app("script", "https://outside.invalid"), []);
    assert.deepEqual(await parse(post("text/plain", "script", "csp")), []);
    assert.deepEqual(await parse(new Request(origin + "/")), []);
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
            "document-uri": origin + "/?private",
            "script-sample": "sensitive",
        },
    };
    const event = await parse(post("application/csp-report", JSON.stringify(legacy)));
    assert.equal(event[0].kind, "script-src/inline");
    assert.deepEqual(await reports({ ...one, url: "https://other.invalid" }), []);
    assert.deepEqual(await reports(report("inline", { effectiveDirective: "private" })), []);
    assert.equal((await reports(report("https://matrix.beeper.com/secret")))[0].kind, "connect-src/homeserver");
});

test("urgent, repeated and expired faults have separate thresholds and cooldowns", () => {
    const s = state();
    const add = (kind, t) => record(s, { kind, release: "0123abcd" }, t * 60000);
    add("script-src-elem/external", 0);
    add("script-src-elem/external", 1);
    assert.equal(s.pending.length, 1);
    add("startup", 0);
    add("startup", 11);
    assert.equal(s.pending.length, 1);
    add("startup", 12);
    for (let i = 0; i < 4; i++) add("rejection", i);
    assert.equal(s.pending.length, 2);
    add("rejection", 5);
    add("script-src-elem/external", 361);
    assert.equal(s.pending.length, 4);
});

test("two failed probes page once, then send recovery and only non-empty daily summaries", () => {
    const s = state();
    probe(s, false, 0);
    assert.equal(s.pending.length, 0);
    probe(s, false, 300000);
    probe(s, false, 600000);
    assert.equal(s.pending.length, 1);
    probe(s, true, 900000);
    probe(s, true, 1200000);
    assert.match(s.pending[1], /recovered/);
    record(s, { kind: "render" }, 1500000);
    probe(s, true, 86400000);
    probe(s, true, 172800000);
    assert.equal(s.pending.length, 3);
    assert.match(s.pending[2], /1 x render/);
});
