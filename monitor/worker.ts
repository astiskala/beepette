/**
 * @file Checks beepette.app and alerts on faults. Optional feature counts go to a separate object without alerts.
 */

import { DurableObject } from "cloudflare:workers";
import {
    fresh,
    isKnown,
    learn,
    limitKey,
    origin,
    parse,
    probe,
    record,
    releaseOf,
    take,
    usage,
    type Count,
    type Counters,
    type Report,
} from "./events.ts";

/** What Cloudflare gives this Worker, as its configuration names it. */
interface Bindings {
    USAGE: DurableObjectNamespace<Usage>;
    INCIDENTS: DurableObjectNamespace<Incidents>;
    LIMIT: RateLimit;
}

/**
 * Keeps the counters, and sends the alerts. It only ever sees reports that were reduced to known words. Alerts go out
 * from an alarm, without any visitor's request attached.
 */
export class Incidents extends DurableObject<Bindings> {
    private asked = 0;
    private lookup?: Promise<string | undefined>;
    private last: Promise<unknown> = Promise.resolve();

    /**
     * Changes the counters after any change that is still being saved. Reports that waited for the same answer from the
     * site go on together, and would otherwise all count from the same number.
     */
    private change(run: () => Promise<void>): Promise<void> {
        const done = this.last.then(run);
        this.last = done.catch(() => undefined);
        return done;
    }

    /**
     * The build the site serves, asked at most every two seconds and shared by all who wait for it. Every report from
     * an unknown build gets an answer this fresh, so forged ones can't use up the check that a real one needs.
     */
    private current(now: number): Promise<string | undefined> {
        if (!this.lookup || now - this.asked > 2000) {
            this.asked = now;
            this.lookup = buildNow().catch(() => undefined);
        }
        return this.lookup;
    }

    /**
     * Counts these reports, and the result of a check of the site if there is one. `served` is the build that the check
     * found.
     */
    async update(events: Report[], healthy?: boolean, served?: string): Promise<void> {
        const now = Date.now();
        const store = this.ctx.storage;
        const before = await store.get<Counters>("counters");
        // A new build can report a fault before the next scheduled check has seen it.
        const isNew = events.some((e) => !isKnown(before ?? {}, e.release));
        const release = isNew ? await this.current(now) : served;
        await this.change(async () => {
            // Read again, because other reports may have been counted meanwhile.
            const state: Counters = (await store.get<Counters>("counters")) ?? { groups: {}, pending: [] };
            learn(state, release);
            for (const event of events) record(state, event, now);
            if (healthy !== undefined) probe(state, healthy, now);
            await store.put("counters", state);
            if ((state.pending.length || state.outages?.length) && (await store.getAlarm()) === null) {
                await store.setAlarm(Math.max(now + 2000, state.next ?? 0));
            }
        });
    }
    /** Whether all is well. The watchdog outside Cloudflare gets no more than this. */
    async healthy(): Promise<boolean> {
        return fresh(await this.ctx.storage.get<Counters>("counters"), Date.now());
    }
    /** Sends what is waiting, when Cloudflare wakes this up. */
    override alarm(): Promise<void> {
        return this.change(() => this.send());
    }
    /** Writes the alerts to the log, a batch at a time and at most one batch a minute. */
    private async send(): Promise<void> {
        const store = this.ctx.storage;
        const state = await store.get<Counters>("counters");
        if (!state || !(state.pending.length || state.outages?.length)) return;
        // Workers Issues groups console errors and sends them through Cloudflare Notifications.
        // Drain bursts in one notification. No raw request or exception reaches the issue.
        // The site check is our own, so its result never shares a message with reports that anyone can send.
        const outages = (state.outages ?? []).splice(0);
        if (outages.length) console.error(`Beepette site check: ${outages.join(" | ")}`);
        const batch = take(state);
        if (batch.length) console.error(`Beepette unverified reports: ${batch.join(" | ")}`);
        state.next = Date.now() + 60000;
        await store.put("counters", state);
        if (state.pending.length) await store.setAlarm(state.next);
    }
}

/** Milliseconds in a UTC day. */
const DAY = 86400000;

/** Only daily sums survive a request. Read them in Cloudflare Data Studio. */
export class Usage extends DurableObject<Bindings> {
    /** Creates the table first, so that the alarm can rely on it as well. */
    constructor(ctx: DurableObjectState, env: Bindings) {
        super(ctx, env);
        ctx.storage.sql.exec(
            "CREATE TABLE IF NOT EXISTS usage (day INTEGER, feature TEXT, uses INTEGER, reach INTEGER, PRIMARY KEY(day,feature))",
        );
    }

    /** Adds all counters together, scheduling expiry even if nobody reports again. */
    async add(rows: Count[]): Promise<void> {
        const store = this.ctx.storage;
        const day = Math.floor(Date.now() / DAY);
        if ((await store.getAlarm()) === null) await store.setAlarm((day + 1) * DAY);
        store.transactionSync(() => {
            for (const [key, uses, first] of rows) {
                store.sql.exec(
                    "INSERT INTO usage VALUES (?, ?, ?, ?) ON CONFLICT(day,feature) DO UPDATE SET uses=uses+excluded.uses, reach=reach+excluded.reach",
                    day,
                    key,
                    uses,
                    first,
                );
            }
        });
    }

    /** Retains today and the previous 89 UTC days. */
    override async alarm(): Promise<void> {
        const store = this.ctx.storage;
        const day = Math.floor(Date.now() / DAY);
        store.sql.exec("DELETE FROM usage WHERE day <= ?", day - 90);
        if (store.sql.exec("SELECT 1 FROM usage LIMIT 1").toArray().length) await store.setAlarm((day + 1) * DAY);
    }
}

/** The object that holds fault counters. */
function counter(env: Bindings) {
    return env.INCIDENTS.getByName("production");
}

/**
 * Fetches the home page. Only public files on our own domain are ever fetched, without following a redirect or signing
 * in.
 */
const home = () => fetch(`${origin}/`, { redirect: "manual", signal: AbortSignal.timeout(15000) });

/** The build that the site serves now. */
async function buildNow(): Promise<string | undefined> {
    const page = await home();
    await page.body?.cancel();
    return page.ok ? releaseOf(page.headers) : undefined;
}

/** Whether the page can be used. */
async function check(page: Response): Promise<boolean> {
    if (
        !releaseOf(page.headers) ||
        !page.ok ||
        !page.headers.get("content-security-policy")?.includes("frame-ancestors")
    ) {
        return false;
    }
    const source = await page.text();
    const entry = /src="(\/assets\/index-[\w-]+\.js)"/.exec(source)?.[1];
    if (!entry || !source.includes("Beepette")) return false;
    const js = await fetch(origin + entry, {
        method: "HEAD",
        redirect: "manual",
        signal: AbortSignal.timeout(15000),
    });
    return js.ok && !!js.headers.get("content-type")?.includes("javascript");
}

export default {
    async fetch(request: Request, env: Bindings): Promise<Response> {
        if (request.method === "GET" && request.url === `${origin}/_reports/health`) {
            return new Response(null, {
                status: (await counter(env).healthy()) ? 204 : 503,
                headers: { "Cache-Control": "no-store" },
            });
        }
        if (request.method !== "POST") return new Response(null, { status: 405 });
        const limit = await env.LIMIT.limit({ key: limitKey(request) });
        if (!limit.success) return new Response(null, { status: 429 });
        if (request.url === `${origin}/_reports/usage`) {
            const rows = await usage(request).catch(() => []);
            if (!rows.length) return new Response(null, { status: 400 });
            await env.USAGE.getByName("production").add(rows);
            return new Response(null, { status: 204 });
        }
        const events = await parse(request).catch(() => []);
        if (!events.length) return new Response(null, { status: 400 });
        for (const event of events) console.info(event);
        await counter(env).update(events);
        return new Response(null, { status: 204 });
    },
    async scheduled(_: ScheduledController, env: Bindings): Promise<void> {
        const page = await home().catch(() => undefined);
        const release = page?.ok ? releaseOf(page.headers) : undefined;
        const healthy = !!page && (await check(page).catch(() => false));
        console.info({ probe: healthy ? "healthy" : "failed" });
        await counter(env).update([], healthy, release);
    },
} satisfies ExportedHandler<Bindings>;
