/**
 * @file Loads the files of messages, saves them, and gets the person's own ready to send. Unlocked files stay in memory
 * only.
 */

import { useEffect, useState } from "react";
import type { Media, Message } from "../domain/types.ts";
import { cleaned, mayNamePlace } from "../domain/photo.ts";
import { TooBig, type Part, type Source } from "../source/source.ts";
import { useSource } from "./data.ts";
import type { Attached } from "./state.ts";
import { turns } from "./turns.ts";
import { say, withReason, wordsOf } from "./notice.ts";

/** How many bytes of files to hold. Beyond that, those that nobody shows go, the oldest first. */
const KEEP = 200e6;
/** How many files load at the same time. */
const AT_ONCE = 4;

/** A file that is loaded or on its way. */
interface Held {
    url: Promise<string>;
    bytes: number;
    users: number;
    /** The most it may take in, while it loads for nobody in particular. */
    limit: number | undefined;
    /** Stops it, until it has arrived. */
    stop: AbortController | undefined;
}
/** The files held now, by the part of the message they are, the one used longest ago first. */
const held = new Map<string, Held>();
const inTurn = turns(AT_ONCE);

/** Lets go of files that nobody looks at, the oldest first, once they take up too much memory. */
function release(): void {
    let total = [...held.values()].reduce((n, h) => n + h.bytes, 0);
    for (const [key, h] of held) {
        if (total <= KEEP) return;
        if (h.users) continue;
        total -= h.bytes;
        held.delete(key);
        void h.url.then(
            (u) => URL.revokeObjectURL(u),
            () => undefined,
        );
    }
}

/** Names one part of a message, such as its file or its small picture. */
const keyOf = (m: Message, part: Part) =>
    `${typeof part === "string" ? part : `link ${part.link}`} ${m.chatId} ${m.id}`;

/** Starts to load a file when it is its turn. */
function start(source: Source, m: Message, part: Part, limit: number | undefined): Held {
    const stop = new AbortController();
    const { signal } = stop;
    const load = () =>
        signal.aborted ? Promise.reject(new Error("Stopped")) : source.load(m, part, { limit, signal });
    const entry: Held = { url: Promise.resolve(""), bytes: 0, users: 0, limit, stop };
    entry.url = inTurn(load).then((blob) => {
        entry.bytes = blob.size;
        entry.limit = undefined;
        entry.stop = undefined;
        release();
        return URL.createObjectURL(blob);
    });
    return entry;
}

/**
 * Ends one use of a file. If nobody else waits for it, it stops loading. A file that has arrived is kept for a while.
 */
function letGo(entry: Held, key: string): void {
    entry.users--;
    if (!entry.users && entry.stop) {
        entry.stop.abort();
        if (held.get(key) === entry) held.delete(key);
    }
    release();
}

/** Gives a file that is loaded or on its way, and else starts to load it. */
function hold(source: Source, m: Message, part: Part, limit?: number): Held {
    const key = keyOf(m, part);
    const before = held.get(key);
    // One that may only take in so much is no use to someone who asked for all of it.
    const known = before && (before.limit === undefined || before.limit === limit) ? before : undefined;
    // Moved to the end, so the one used longest ago goes first.
    held.delete(key);
    const entry = known ?? start(source, m, part, limit);
    held.set(key, entry);
    // A failed load can be tried again.
    if (!known) entry.url.catch(() => held.get(key) === entry && held.delete(key));
    return entry;
}

/** Loads a file once `wanted`, and keeps it while the component shows it. One over the limit is `big`, not an error. */
export function useFile(
    m: Message,
    part: Part,
    wanted: boolean,
    limit?: number,
): { url: string | undefined; error: string | undefined; big: boolean; retry: () => void } {
    const source = useSource();
    const file = keyOf(m, part);
    const key = `${file} ${limit ?? ""}`;
    const [state, setState] = useState<{ key?: string; url?: string; error?: string; big?: boolean }>({});
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        if (!wanted) return;
        let on = true;
        const entry = hold(source, m, part, limit);
        entry.users++;
        entry.url.then(
            (url) => on && setState({ key, url }),
            (e: unknown) =>
                on &&
                setState(e instanceof TooBig ? { key, big: true } : { key, error: wordsOf(e, "Couldn't load this.") }),
        );
        return () => {
            on = false;
            letGo(entry, file);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- the key stands for the message and the part, which can be new objects
    }, [source, key, wanted, attempt]);
    const now = state.key === key ? state : {};
    return {
        url: now.url,
        error: now.error,
        big: now.big ?? false,
        retry: () => {
            setState({});
            setAttempt((n) => n + 1);
        },
    };
}

/** Has the browser save what is at an address. It is never opened in the page, where it could act as Beepette. */
function offer(url: string, name: string): void {
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
}

/** Saves a file that isn't part of a message to the person's downloads. */
export function saveAs(file: Blob, name: string): void {
    const url = URL.createObjectURL(file);
    offer(url, name);
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Saves a message's file to the person's downloads. */
async function saveFile(source: Source, m: Message, name: string): Promise<void> {
    const entry = hold(source, m, "file");
    entry.users++;
    try {
        offer(await entry.url, name);
    } finally {
        // The browser needs the address a little longer than the click.
        setTimeout(() => letGo(entry, keyOf(m, "file")), 60_000);
    }
}

/** The kind of a file by its type. Pictures that not every browser can show count as plain files. */
function kindOf(type: string): Media["kind"] {
    if (/^image\/(?:jpeg|png|gif|webp|avif|bmp)$/.test(type)) return "image";
    if (type.startsWith("video/")) return "video";
    return type.startsWith("audio/") ? "audio" : "file";
}

/** Saves a file from a message, and says so if that fails. A big one first takes a while to arrive. */
export function useDownload(m: Message, media: Media): { saving: boolean; save: () => void } {
    const source = useSource();
    const [saving, setSaving] = useState(false);
    const save = () => {
        if (saving) return;
        setSaving(true);
        void download(source, m, media).finally(() => setSaving(false));
    };
    return { saving, save };
}

/** Saves a file from a message, and says so if that fails. It settles when that is over, either way. */
export const download = (source: Source, m: Message, media: Media): Promise<void> =>
    saveFile(source, m, media.name).catch((e: unknown) => say(withReason(`Couldn't save ${media.name}.`, e)));

/** Waits for a file to load or fail, but no longer than a few seconds. */
const settle = <T>(el: HTMLMediaElement | HTMLImageElement, event: string, read: () => T): Promise<T | undefined> =>
    new Promise((resolve) => {
        el.addEventListener(event, () => resolve(read()), { once: true });
        el.addEventListener("error", () => resolve(undefined), { once: true });
        setTimeout(() => resolve(undefined), 5000);
    });

/**
 * The longest side of a small picture, in pixels. Big enough to look right in a chat, and small enough to load at once.
 */
const SMALL = 800;

/** Draws a smaller picture, which other apps show until the whole file is loaded. */
async function shrink(
    el: HTMLImageElement | HTMLVideoElement,
    width: number,
    height: number,
): Promise<Attached["small"]> {
    const scale = Math.min(1, SMALL / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const pen = canvas.getContext("2d");
    if (!pen) return undefined;
    // JPEG has no see-through parts.
    pen.fillStyle = "#fff";
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.drawImage(el, 0, 0, canvas.width, canvas.height);
    const data = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8));
    return data ? { data, width: canvas.width, height: canvas.height, bytes: data.size } : undefined;
}

/** Pictures of no more bytes than this go without a smaller one, since they load at once anyway. */
const LIGHT = 100_000;

/** Finds the size or length other apps need to lay a file out. A file that can't be read goes without. */
async function measure(
    { kind, mime, bytes = 0 }: Media,
    url: string,
): Promise<{ facts: Partial<Media>; small?: Attached["small"] }> {
    if (kind === "image") {
        const img = new Image();
        const size = settle(img, "load", () => ({ width: img.naturalWidth, height: img.naturalHeight }));
        img.src = url;
        const facts = await size;
        // A still picture would stand in for one that moves.
        if (!facts || bytes <= LIGHT || mime === "image/gif") return { facts: facts ?? {} };
        return { facts, small: await shrink(img, facts.width, facts.height).catch(() => undefined) };
    }
    if (kind !== "video" && kind !== "audio") return { facts: {} };
    const el = document.createElement(kind);
    const facts = settle(el, "loadedmetadata", () => ({
        ...(Number.isFinite(el.duration) ? { seconds: el.duration } : {}),
        ...(el instanceof HTMLVideoElement && el.videoWidth ? { width: el.videoWidth, height: el.videoHeight } : {}),
    }));
    el.preload = kind === "video" ? "auto" : "metadata";
    el.muted = true;
    el.src = url;
    const known = await facts;
    if (!(el instanceof HTMLVideoElement) || !el.videoWidth) return { facts: known ?? {} };
    // A video has a picture only once its first part is there. Some browsers wait with that until it plays.
    if (el.readyState < el.HAVE_CURRENT_DATA && !(await settle(el, "loadeddata", () => true))) {
        return { facts: known ?? {} };
    }
    return { facts: known ?? {}, small: await shrink(el, el.videoWidth, el.videoHeight).catch(() => undefined) };
}

/** Gets a file ready to send: removes the place from it, measures it and makes a small picture. */
export async function attach(file: File): Promise<Attached> {
    const mime = file.type || "application/octet-stream";
    // The start of the file decides, since some systems don't know the type of a phone's photos.
    const placed = mayNamePlace(new Uint8Array(await file.slice(0, 12).arrayBuffer()));
    const clean = placed ? cleaned(new Uint8Array(await file.arrayBuffer())) : undefined;
    const data = clean ? new Blob([clean.data], { type: mime }) : file;
    const url = URL.createObjectURL(data);
    const info: Media = { kind: kindOf(mime), name: file.name || "file", mime, bytes: data.size };
    const { facts, small } = await measure(info, url);
    // A picture the browser can't open might still open for others, as a plain file.
    const kind = info.kind === "image" && !facts.width ? "file" : info.kind;
    return {
        id: crypto.randomUUID(),
        info: { ...info, ...facts, kind },
        data,
        url,
        ...(small ? { small } : {}),
        ...(clean?.unsure ? { mayNamePlace: true } : {}),
    };
}
