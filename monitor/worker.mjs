import { DurableObject } from "cloudflare:workers";
import { origin, parse, record, probe } from "./events.mjs";

/** Aggregate only sanitized events. Alarms run without any visitor request attached. */
export class Incidents extends DurableObject {
    async update(events, healthy) {
        const now = Date.now();
        const store = this.ctx.storage;
        const state = (await store.get("counters")) ?? { groups: {}, pending: [] };
        for (const event of events) record(state, event, now);
        if (healthy !== undefined) probe(state, healthy, now);
        await store.put("counters", state);
        if (state.pending.length && (await store.getAlarm()) === null)
            await store.setAlarm(Math.max(now + 2000, state.next ?? 0));
    }
    async alarm() {
        const store = this.ctx.storage;
        const state = await store.get("counters");
        if (!state?.pending.length) return;
        // Workers Issues groups console errors and sends them through Cloudflare Notifications.
        // Drain bursts in one notification. No raw request or exception reaches the issue.
        const batch = state.pending.splice(0);
        console.error("Beepette: " + batch.join(" | "));
        state.next = Date.now() + 60000;
        await store.put("counters", state);
    }
}

function counter(env) {
    return env.INCIDENTS.getByName("production");
}

/** Fetch only public files on our own domain. Never follow a redirect or sign in. */
async function check() {
    const options = { redirect: "manual", signal: AbortSignal.timeout(15000) };
    const page = await fetch(origin + "/", options);
    if (!page.ok || !page.headers.get("content-security-policy")?.includes("frame-ancestors")) return false;
    const source = await page.text();
    const entry = /src="(\/assets\/index-[\w-]+\.js)"/.exec(source)?.[1];
    if (!entry || !source.includes("Beepette")) return false;
    const js = await fetch(origin + entry, { ...options, method: "HEAD" });
    return js.ok && !!js.headers.get("content-type")?.includes("javascript");
}

export default {
    async fetch(request, env) {
        if (request.method !== "POST") return new Response(null, { status: 405 });
        const limit = await env.LIMIT.limit({ key: request.headers.get("cf-connecting-ip") ?? "unknown" });
        if (!limit.success) return new Response(null, { status: 429 });
        const events = await parse(request).catch(() => []);
        if (!events.length) return new Response(null, { status: 400 });
        for (const event of events) console.info(event);
        await counter(env).update(events);
        return new Response(null, { status: 204 });
    },
    async scheduled(_, env) {
        const healthy = await check().catch(() => false);
        console.info({ probe: healthy ? "healthy" : "failed" });
        await counter(env).update([], healthy);
    },
};
