import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { beforeEach, mock } from "node:test";
import { origin, type Counters } from "./events.ts";

// Only Cloudflare has this module. The class in it does no more than keep what it is given.
const stub = "export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }";
registerHooks({
    resolve: (name, context, next) =>
        name === "cloudflare:workers"
            ? { url: `data:text/javascript,${encodeURIComponent(stub)}`, shortCircuit: true }
            : next(name, context),
});
const { default: worker, Incidents, Usage } = await import("./worker.ts");

const BUILD = "0123abcd";
const page = '<title>Beepette</title><script type="module" src="/assets/index-a_1-B.js"></script>';
const headers = {
    "Reporting-Endpoints": `faults="${origin}/_reports/csp/${BUILD}"`,
    "Content-Security-Policy": "frame-ancestors 'none'",
};

/** What the site answers with. A test changes it to break the site. */
let site: () => Response;
let script: () => Response;
let asked: string[];
/** What the monitor stored, and when it asked to be woken. */
let stored: Counters | undefined;
let alarm: number | null;
let allowed: boolean;
let limited: string[];
let env: Parameters<typeof worker.fetch>[1];
let incidents: InstanceType<typeof Incidents>;
const alerts = mock.method(console, "error", () => undefined);
const info = mock.method(console, "info", () => undefined);
mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    await Promise.resolve();
    asked.push(`${init?.method ?? "GET"} ${url} ${init?.redirect ?? ""}`);
    return init?.method === "HEAD" ? script() : site();
});

beforeEach(() => {
    site = () => new Response(page, { headers });
    script = () => new Response(null, { headers: { "Content-Type": "text/javascript" } });
    [asked, stored, alarm, allowed, limited] = [[], undefined, null, true, []];
    alerts.mock.resetCalls();
    info.mock.resetCalls();
    const storage = {
        get: () => Promise.resolve(structuredClone(stored)),
        put: (_: string, value: Counters) => {
            stored = structuredClone(value);
            return Promise.resolve();
        },
        getAlarm: () => Promise.resolve(alarm),
        setAlarm: (time: number) => {
            alarm = time;
            return Promise.resolve();
        },
    };
    env = {
        LIMIT: {
            limit: ({ key }: { key: string }) => {
                limited.push(key);
                return Promise.resolve({ success: allowed });
            },
        },
        INCIDENTS: { getByName: () => incidents },
    } as unknown as typeof env;
    incidents = new Incidents({ storage } as unknown as DurableObjectState, env);
});

const send = (path: string, init: RequestInit = {}) => worker.fetch(new Request(origin + path, init), env);
const report = (kind: string, build = BUILD) =>
    send(`/_reports/app/${build}`, { method: "POST", headers: { "Content-Type": "text/plain", origin }, body: kind });
const visit = () => worker.scheduled({} as ScheduledController, env);
const health = async () => (await send("/_reports/health")).status;
const said = () => alerts.mock.calls.map(({ arguments: [line] }: { arguments: unknown[] }) => line);

test("an alarm drops a previously queued summary and still sends the fault", async () => {
    await report("crypto");
    assert.ok(stored);
    stored.pending.unshift("Daily summary (UTC), counts with last observed platform:\n1 x crypto");
    info.mock.resetCalls();
    await incidents.alarm();
    assert.equal(info.mock.calls.length, 0);
    assert.deepEqual(stored.pending, []);
    assert.equal(said().length, 1);
    assert.match(String(said()[0]), /^Beepette unverified reports: crypto /);
    assert.doesNotMatch(String(said()[0]), /Daily summary/);
});

test("a fault from the build the site serves is counted, then sent once by the alarm", async () => {
    assert.equal((await report("crypto")).status, 204);
    assert.equal(stored?.pending.length, 1);
    assert.ok(alarm);
    await incidents.alarm();
    assert.equal(said().length, 1);
    assert.match(String(said()[0]), /^Beepette unverified reports: crypto \| 0123abcd/);
    await incidents.alarm();
    assert.equal(said().length, 1);
});

test("many reports from unknown builds ask the site only once", async () => {
    await Promise.all(Array.from({ length: 5 }, () => report("crypto", "ffffffff")));
    assert.deepEqual(asked, [`GET ${origin}/ manual`]);
    assert.deepEqual([stored?.groups, stored?.pending], [{}, []]);
    assert.equal(alarm, null);
});

test("reports are still accepted while the site can't be reached", async () => {
    site = () => {
        throw new Error("offline");
    };
    assert.equal((await report("crypto")).status, 204);
    assert.deepEqual([stored?.groups, stored?.pending], [{}, []]);
});

test("anything but a valid report is refused before it is counted", async () => {
    assert.equal((await send(`/_reports/app/${BUILD}`)).status, 405);
    assert.equal((await report("a private message")).status, 400);
    assert.equal((await send(`/_reports/csp/${BUILD}`, { method: "POST", body: "{" })).status, 400);
    allowed = false;
    assert.equal((await report("crypto")).status, 429);
    assert.equal(stored, undefined);
    assert.deepEqual(limited, ["app:unknown", "csp:unknown", "app:unknown"]);
});

test("the heartbeat is only healthy after the scheduled check has passed", async () => {
    assert.equal(await health(), 503);
    await visit();
    assert.equal(await health(), 204);
    assert.deepEqual(asked, [`GET ${origin}/ manual`, `HEAD ${origin}/assets/index-a_1-B.js manual`]);
    assert.deepEqual(stored?.releases, [BUILD]);
});

for (const [name, breakIt] of Object.entries({
    "can't be reached": () => (site = () => assert.fail("offline")),
    "answers with an error": () => (site = () => new Response(page, { status: 500, headers })),
    "has no security policy": () =>
        (site = () => new Response(page, { headers: { "Reporting-Endpoints": headers["Reporting-Endpoints"] } })),
    "doesn't name its build": () =>
        (site = () =>
            new Response(page, { headers: { "Content-Security-Policy": headers["Content-Security-Policy"] } })),
    "serves another page": () => (site = () => new Response("<title>Parked</title>", { headers })),
    "serves the page in place of its script": () =>
        (script = () => new Response(null, { headers: { "Content-Type": "text/html" } })),
})) {
    test(`a site that ${name} is reported after the second check, and so is its recovery`, async () => {
        await visit();
        const [works, serves] = [site, script];
        breakIt();
        await visit();
        assert.equal(alarm, null);
        await visit();
        assert.equal(await health(), 503);
        await incidents.alarm();
        [site, script] = [works, serves];
        await visit();
        assert.equal(await health(), 204);
        await incidents.alarm();
        assert.match(
            said().join("\n"),
            /^Beepette site check: Site check failed.*\nBeepette site check: Site recovered/,
        );
    });
}

test("usage is bounded, isolated from alerts, summed in SQLite and expired even without further visits", async () => {
    const db = new DatabaseSync(":memory:");
    let next: number | null = null;
    const storage = {
        sql: {
            exec: (sql: string, ...args: (string | number)[]) => {
                const rows = db.prepare(sql).all(...args);
                return { toArray: () => rows };
            },
        },
        transactionSync: (run: () => void) => run(),
        getAlarm: () => Promise.resolve(next),
        setAlarm: (time: number) => {
            next = time;
            return Promise.resolve();
        },
    };
    const counter = new Usage({ storage } as unknown as DurableObjectState, env);
    Object.assign(env, { USAGE: { getByName: () => counter } });
    const post = async (body: string, from = origin) =>
        (await send("/_reports/usage", { method: "POST", headers: { origin: from }, body })).status;
    for (const raw of [
        "null",
        "{",
        "{}",
        `${" ".repeat(1100)}{"search":[1,1]}`,
        '{"search":[256,1]}',
        '{"search":[1,2]}',
        '{"search":[1,0],"private":[1,1]}',
        '{"active":[2,1]}',
    ]) {
        assert.equal(await post(raw), 400);
    }
    assert.equal(await post('{"search":[1,1]}', "https://other.invalid"), 400);
    assert.equal(await post('{"search":[2,1],"active":[1,1]}'), 204);
    assert.equal(await post('{"search":[3,0]}'), 204);
    assert.ok(limited.every((k) => k.startsWith("usage:")));
    assert.equal(stored, undefined);
    assert.ok(next);
    assert.deepEqual(
        { ...db.prepare("SELECT uses,reach FROM usage WHERE feature='search'").get() },
        { uses: 5, reach: 1 },
    );
    db.exec("UPDATE usage SET day=day-90 WHERE feature='active'");
    await counter.alarm();
    assert.equal(db.prepare("SELECT count(*) AS n FROM usage").get()?.n, 1);
    db.close();
});
