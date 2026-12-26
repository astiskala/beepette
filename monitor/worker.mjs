import { DurableObject } from "cloudflare:workers";
import { fresh, isKnown, learn, limitKey, origin, parse, probe, record, releaseOf, take } from "./events.mjs";

/** Aggregate only sanitized events. Alarms run without any visitor request attached. */
export class Incidents extends DurableObject {
    asked = 0;
    /**
     * The build the site serves, asked at most every two seconds and shared by all who wait for it. Every report from
     * an unknown build gets an answer this fresh, so forged ones can't use up the check that a real one needs.
     */
    current(now) {
        if (!this.lookup || now - this.asked > 2000) {
            this.asked = now;
            this.lookup = served().catch(() => undefined);
        }
        return this.lookup;
    }

    async update(events, healthy, release) {
        const now = Date.now();
        const store = this.ctx.storage;
        const before = await store.get("counters");
        // A new build can report a fault before the next scheduled check has seen it.
        if (events.some((e) => !isKnown(before ?? {}, e.release))) release = await this.current(now);
        // Read again, because other reports may have been counted meanwhile.
        const state = (await store.get("counters")) ?? { groups: {}, pending: [] };
        learn(state, release);
        for (const event of events) record(state, event, now);
        if (healthy !== undefined) probe(state, healthy, now);
        await store.put("counters", state);
        if ((state.pending.length || state.outages?.length) && (await store.getAlarm()) === null)
            await store.setAlarm(Math.max(now + 2000, state.next ?? 0));
    }
    /** Expose only a yes/no answer to the external watchdog. */
    async healthy() {
        return fresh(await this.ctx.storage.get("counters"), Date.now());
    }
    async alarm() {
        const store = this.ctx.storage;
        const state = await store.get("counters");
        if (!state?.pending.length && !state?.outages?.length) return;
        // Workers Issues groups console errors and sends them through Cloudflare Notifications.
        // Drain bursts in one notification. No raw request or exception reaches the issue.
        // The site check is our own, so its result never shares a message with reports that anyone can send.
        const outages = (state.outages ?? []).splice(0);
        if (outages.length) console.error("Beepette site check: " + outages.join(" | "));
        const batch = take(state);
        if (batch.length) console.error("Beepette unverified reports: " + batch.join(" | "));
        state.next = Date.now() + 60000;
        await store.put("counters", state);
        if (state.pending.length) await store.setAlarm(state.next);
    }
}

function counter(env) {
    return env.INCIDENTS.getByName("production");
}

/** Fetch only public files on our own domain. Never follow a redirect or sign in. */
const home = () => fetch(origin + "/", { redirect: "manual", signal: AbortSignal.timeout(15000) });

/** The build that the site serves now. */
async function served() {
    const page = await home();
    await page.body?.cancel();
    return page.ok ? releaseOf(page.headers) : undefined;
}

/** Whether the page can be used. */
async function check(page) {
    if (
        !releaseOf(page.headers) ||
        !page.ok ||
        !page.headers.get("content-security-policy")?.includes("frame-ancestors")
    )
        return false;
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
    async fetch(request, env) {
        if (request.method === "GET" && request.url === origin + "/_reports/health") {
            return new Response(null, {
                status: (await counter(env).healthy()) ? 204 : 503,
                headers: { "Cache-Control": "no-store" },
            });
        }
        if (request.method !== "POST") return new Response(null, { status: 405 });
        const limit = await env.LIMIT.limit({ key: limitKey(request) });
        if (!limit.success) return new Response(null, { status: 429 });
        const events = await parse(request).catch(() => []);
        if (!events.length) return new Response(null, { status: 400 });
        for (const event of events) console.info(event);
        await counter(env).update(events);
        return new Response(null, { status: 204 });
    },
    async scheduled(_, env) {
        const page = await home().catch(() => undefined);
        const release = page?.ok ? releaseOf(page.headers) : undefined;
        const healthy = !!page && (await check(page).catch(() => false));
        console.info({ probe: healthy ? "healthy" : "failed" });
        await counter(env).update([], healthy, release);
    },
};
