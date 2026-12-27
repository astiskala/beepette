/**
 * @file Stands between the app and Synapse. It adds the parts of Beeper's server that the app uses, following
 * https://github.com/beeper/synapse/blob/8706c0d909/synapse/rest/client/account_data.py, and it can lose requests.
 */

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

/** What can go wrong with a message on its way. */
export type Fault =
    /** The message arrives, and the answer is lost. */
    | "lose answer"
    /** The same, for every repeat too. The browser itself repeats a reset request. */
    | "lose every answer"
    /** The message never arrives. */
    | "lose request"
    | "too fast"
    | "refuse";

/** A running proxy, with what it does to requests and what it saw. */
export interface Proxy {
    /** Applied to the next messages, one each. */
    faults: Fault[];
    /** Messages that never get through until they are taken off. The browser itself repeats a reset request. */
    lost: Set<string>;
    /** Messages that arrive but are never answered. */
    unanswered: Set<string>;
    /** While set, the app hears nothing new from the server, and only a page that starts afresh gets an answer. */
    deaf: boolean;
    /** Stops what is being sent to these chats until it is called off. */
    held: Set<string>;
    /** Chats that can't be archived or marked as read until they are taken off. */
    refused: Set<string>;
    /** What becomes of requests for older messages while it is set. Those that wait go on once it is taken off. */
    history: "wait" | "refuse" | "lose" | undefined;
    /** How many of the next uploads get cut off. */
    failUploads: number;
    /** Every message request the app made, in order. */
    sends: { chatId: string; type: string; id: string }[];
    /** Every other request that changes something, without ids. */
    writes: Map<string, number>;
    /** What each upload gave away beside its bytes. */
    uploads: { named: boolean; type: string }[];
    close: () => void;
}

/** Beeper's own request that archives chats and marks them as read. */
const INBOX = /^\/_matrix\/client\/unstable\/com\.beeper\.inbox\/user\/([^/]+)\/rooms\/([^/]+)\/inbox_state$/;
/** A request that sends a message: its chat, its type and its id. */
const SEND = /\/rooms\/([^/]+)\/send\/([^/]+)\/([^/?]+)/;
/** A request for older messages. */
const HISTORY = /\/rooms\/[^/]+\/messages\?/;
const CORS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, HEAD, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "X-Requested-With, Content-Type, Authorization",
};

/** Reads all of a request. */
const read = async (req: IncomingMessage): Promise<Buffer> => {
    const parts: Buffer[] = [];
    for await (const part of req) parts.push(part as Buffer);
    return Buffer.concat(parts);
};
/** Answers a request without asking Synapse. */
const answer = (res: ServerResponse, status: number, body: unknown): ServerResponse =>
    res.writeHead(status, { ...CORS, "Content-Type": "application/json" }).end(JSON.stringify(body));

/** Starts a proxy in front of the server at `target`. */
export function startProxy(target: string, port: number): Proxy {
    const proxy: Proxy = {
        faults: [],
        failUploads: 0,
        deaf: false,
        history: undefined,
        held: new Set(),
        refused: new Set(),
        lost: new Set(),
        unanswered: new Set(),
        sends: [],
        writes: new Map(),
        uploads: [],
        close: () => undefined,
    };

    const forward = (
        req: { method: string; path: string; auth: string; type?: string | undefined },
        body: string | Uint8Array<ArrayBuffer> = "",
    ) =>
        fetch(target + req.path, {
            method: req.method,
            headers: {
                "Content-Type": req.type ?? "application/json",
                ...(req.auth ? { Authorization: req.auth } : {}),
            },
            ...(body.length ? { body } : {}),
        });

    /** The same three writes, with the same times, as Beeper's own handler. */
    async function inboxState(user: string, room: string, auth: string, raw: string): Promise<void> {
        const body = JSON.parse(raw) as {
            done?: { at_delta?: number; at_order?: number };
            marked_unread?: boolean;
            read_markers?: object;
        };
        const ts = Date.now();
        const put = async (path: string, method: string, content: object) => {
            const r = await forward({ method, path: `/_matrix/client/v3${path}`, auth }, JSON.stringify(content));
            if (!r.ok) throw new Error(await r.text());
        };
        const data = `/user/${user}/rooms/${room}/account_data`;
        if (body.done) {
            const done = { updated_ts: ts, at_ts: ts + (body.done.at_delta ?? 0) };
            const order = body.done.at_order === undefined ? {} : { at_order: body.done.at_order };
            await put(`${data}/com.beeper.inbox.done`, "PUT", { ...done, ...order });
        }
        if (body.marked_unread !== undefined)
            await put(`${data}/m.marked_unread`, "PUT", { unread: body.marked_unread, ts });
        if (body.read_markers) await put(`/rooms/${room}/read_markers`, "POST", body.read_markers);
    }

    /** Notes what the app tries to change, and picks what goes wrong with a message. */
    function record(method: string, url: string): Fault | undefined {
        const [, chatId, type, id] = SEND.exec(url) ?? [];
        if (chatId && type && id) {
            proxy.sends.push({ chatId: decodeURIComponent(chatId), type, id });
            const fault = proxy.lost.has(id) ? "lose request" : proxy.faults.shift();
            if (fault === "lose request") proxy.lost.add(id);
            if (fault === "lose every answer") proxy.unanswered.add(id);
            if (proxy.unanswered.has(id)) return "lose answer";
            return fault;
        }
        if (method !== "GET") {
            const what = `${method} ${url.replace(/\?.*/, "").replace(/%[24][^/]*|[!@$][^/]+/g, "…")}`;
            proxy.writes.set(what, (proxy.writes.get(what) ?? 0) + 1);
        }
        if (!HISTORY.test(url)) return undefined;
        if (proxy.history === "lose") return "lose request";
        return proxy.history === "refuse" ? "refuse" : undefined;
    }

    /** Answers one request of the app, or does to it what the test asked for. */
    async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const { method = "GET", url = "/", headers } = req;
        if (method === "OPTIONS") {
            res.writeHead(200, CORS).end();
            return;
        }
        const body = await read(req);
        const auth = headers.authorization ?? "";
        const fault = record(method, url);
        if (method === "POST" && url.includes("/media/v3/upload"))
            proxy.uploads.push({ named: url.includes("?"), type: headers["content-type"] ?? "" });
        await release(url);
        const [, user, room] = INBOX.exec(url) ?? [];
        if (user && room && proxy.refused.has(decodeURIComponent(room)))
            answer(res, 403, { errcode: "M_FORBIDDEN", error: "No" });
        else if (user && room) {
            await inboxState(user, room, auth, body.toString());
            answer(res, 200, {});
        } else if (fault === "too fast") answer(res, 429, { errcode: "M_LIMIT_EXCEEDED", retry_after_ms: 300 });
        else if (fault === "refuse") answer(res, 403, { errcode: "M_FORBIDDEN", error: "No" });
        else if (fault === "lose request") req.socket.destroy();
        else {
            if (proxy.failUploads && url.includes("/upload")) {
                proxy.failUploads--;
                req.socket.destroy();
                return;
            }
            const type = headers["content-type"];
            const upstream = await forward({ method, path: url, auth, type }, new Uint8Array(body));
            await passOn(upstream, url, res, () => fault === "lose answer" && req.socket.destroy());
        }
    }

    /** Waits while this request is held back. */
    async function release(url: string): Promise<void> {
        const target = decodeURIComponent(SEND.exec(url)?.[1] ?? "");
        while (
            proxy.held.has(target) ||
            (proxy.deaf && url.includes("/sync?")) ||
            (proxy.history === "wait" && HISTORY.test(url))
        )
            await new Promise((r) => setTimeout(r, 50));
    }

    /** Gives the app what Synapse answered. `cut` can break the connection first. */
    async function passOn(upstream: Response, url: string, res: ServerResponse, cut: () => void): Promise<void> {
        const data = Buffer.from(await upstream.arrayBuffer());
        cut();
        const type = upstream.headers.get("content-type") ?? "application/json";
        res.writeHead(upstream.status, { ...CORS, "Content-Type": type });
        res.end(/\/(?:sync|messages)\?/.test(url) ? numbered(data.toString()) : data);
    }

    const server = createServer((req, res) => {
        handle(req, res).catch(() => req.socket.destroy());
    }).listen(port, "127.0.0.1");
    proxy.close = () => {
        server.closeAllConnections();
        server.close();
    };
    return proxy;
}

/** Adds the number that Beeper gives every event in `unsigned`. Time is close enough here. */
function numbered(text: string): string {
    return JSON.stringify(JSON.parse(text), (_key, value: unknown) => {
        if (typeof value !== "object" || value === null || !("origin_server_ts" in value)) return value;
        const event = value as { origin_server_ts: number; unsigned?: object };
        return { ...event, unsigned: { ...event.unsigned, "com.beeper.hs.order": event.origin_server_ts } };
    });
}
