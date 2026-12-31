/**
 * @file The service worker. It keeps the app itself, so that it opens without a connection. It never touches Beeper's
 * servers, and nothing a person wrote or received goes in here. A new version waits until no page uses the old one.
 */

/** An event that keeps the worker alive until some work is done. The page's types don't know it. */
interface Work extends Event {
    /** Keeps the worker alive until this is done. */
    waitUntil(work: Promise<unknown>): void;
}
/** A request from a page, which the worker may answer itself. */
interface Load extends Event {
    readonly request: Request;
    /** Answers the request with this, instead of the network. */
    respondWith(answer: Promise<Response>): void;
}
/** `addEventListener` as a service worker has it. */
type Listen = (type: string, listener: (e: never) => void) => void;

/** The build puts the name of every file of this version here. */
declare const __FILES__: string[];
declare const __VERSION__: string;
const NAME = `beepette-${__VERSION__}`;
const listen = addEventListener as unknown as Listen;

listen("install", (e: Work) => e.waitUntil(caches.open(NAME).then((c) => c.addAll(__FILES__))));

/** Deletes what earlier versions of the app stored. */
async function dropOld(): Promise<void> {
    const old = (await caches.keys()).filter((n) => n.startsWith("beepette-") && n !== NAME);
    await Promise.all(old.map((n) => caches.delete(n)));
}
listen("activate", (e: Work) => e.waitUntil(dropOld()));

/** Fetches one of the app's own files from the network. */
// eslint-disable-next-line no-restricted-globals -- the request guard only covers requests to the homeserver
const load = (request: Request) => fetch(request);

/** Some servers say an answer varies with who asks. These files don't. */
const ANY = { ignoreVary: true };

/**
 * Answers a request for the app: with the newest page when there is a connection, and with the saved file for anything
 * else, because a file never changes under the same name.
 */
async function answer(request: Request): Promise<Response> {
    const cache = await caches.open(NAME);
    if (request.mode === "navigate") {
        return load(request).catch(async (e: unknown) => (await cache.match("/", ANY)) ?? Promise.reject(e as Error));
    }
    return (await cache.match(request, ANY)) ?? load(request);
}
listen("fetch", (e: Load) => {
    const { request } = e;
    const { origin, pathname } = new URL(request.url);
    const mine = origin === location.origin && (request.mode === "navigate" || __FILES__.includes(pathname));
    if (mine && request.method === "GET") e.respondWith(answer(request));
});
