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

/** The files for every browser, and the extra ones for an account. */
declare const __FILES__: string[];
declare const __LIVE__: string[];
declare const __VERSION__: string;
const NAME = `beepette-${__VERSION__}`;
const listen = addEventListener as unknown as Listen;

const base = __FILES__;
const live = __LIVE__;
const files = new Set([...base, ...live]);

/** Some servers say an answer varies with who asks. These files don't. */
const ANY = { ignoreVary: true };

/** A complete live installation includes the encryption library, even when its name changed between builds. */
async function hasLive(cache: Cache): Promise<boolean> {
    return (await cache.keys()).some((r) => r.url.endsWith(".wasm"));
}

/** The caches of other versions. */
const others = async () => (await caches.keys()).filter((n) => n.startsWith("beepette-") && n !== NAME);

/** Whether another version kept the files for an account. */
async function othersLive(): Promise<boolean> {
    for (const name of await others()) if (await hasLive(await caches.open(name))) return true;
    return false;
}

/**
 * Fills the cache. A file never changes under the same name, so what an earlier version kept isn't downloaded again. The
 * encryption library goes last, because it stands for a complete set.
 */
async function fill(cache: Cache, names: string[]): Promise<void> {
    const kept = await Promise.all(
        names.map(async (name) => (name.startsWith("/assets/") ? await caches.match(name, ANY) : undefined)),
    );
    const reuse = async (last: boolean) => {
        for (const [i, file] of kept.entries()) {
            const name = names[i] ?? "";
            if (file && name.endsWith(".wasm") === last) await cache.put(name, file);
        }
    };
    await reuse(false);
    await cache.addAll(names.filter((_, i) => !kept[i]));
    await reuse(true);
}

/** On upgrade keep the same offline capabilities before letting the new version take over. */
async function install(): Promise<void> {
    const cache = await caches.open(NAME);
    await fill(cache, (await othersLive()) ? [...base, ...live] : base);
}
listen("install", (e: Work) => e.waitUntil(install()));

/** An opened inbox asks for the whole set at once. No address ever comes from a page. */
async function keepLive(): Promise<void> {
    const cache = await caches.open(NAME);
    if (!(await hasLive(cache))) await fill(cache, live);
}
listen("message", (e: Work & MessageEvent<unknown>) => {
    if (e.data === "keep-live") e.waitUntil(keepLive());
});

/**
 * Deletes what earlier versions of the app stored. One may have finished keeping the files for an account after this
 * version was installed, so that is checked again. If they can't be fetched, the next opened inbox asks for them.
 */
async function dropOld(): Promise<void> {
    if (await othersLive()) await keepLive().catch(() => undefined);
    await Promise.all((await others()).map((n) => caches.delete(n)));
}
listen("activate", (e: Work) => e.waitUntil(dropOld()));

/** Fetches one of the app's own files from the network. */
// eslint-disable-next-line no-restricted-globals -- the request guard only covers requests to the homeserver
const load = (request: Request) => fetch(request);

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
    const mine = origin === location.origin && (request.mode === "navigate" || files.has(pathname));
    if (mine && request.method === "GET") e.respondWith(answer(request));
});
