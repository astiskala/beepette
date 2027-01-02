/** @file Downloads, unlocks, locks and uploads the files of messages, and writes the content that points to them. */

import { allowing, type Check, type GuardState } from "./guard.ts";
import { Attachment, EncryptedAttachment } from "@matrix-org/matrix-sdk-crypto-wasm";
import * as sdk from "matrix-js-sdk";
import type { MatrixClient } from "matrix-js-sdk";
import { obj, str, type Json } from "../beeper/formats.ts";
import { linkPicture } from "../beeper/links.ts";
import type { Media, Small } from "../domain/types.ts";
import { TooBig, type Part, type Within } from "../source/source.ts";
import { unlockFloe } from "./floe.ts";

/** How long a download or an upload may take, in milliseconds. Long enough for a big file on a slow connection. */
const LIMIT = 15 * 60_000;

/** Types the page may show. A file that claims to be a page or a script stays a plain download. */
const SHOWN = /^(?:image\/(?:jpeg|png|gif|webp|avif|bmp)|(?:audio|video)\/[\w.+-]+)$/;

/** Puts a failed download into words. The library's own name an address, which says nothing to a person. */
function explain(e: unknown): Error {
    if (!(e instanceof sdk.MatrixError)) {
        return new Error("Couldn't get this file. Check your connection, then try again.");
    }
    return new Error(
        e.httpStatus === 404
            ? "Beeper no longer has this file."
            : "Couldn't get this file. Beeper answered with an error. Try again.",
    );
}

/**
 * Reads a download into memory, up to a limit in bytes. It counts what really arrives, because the size a message or a
 * server names can be wrong or missing.
 */
async function take(response: Response, limit: number): Promise<Blob> {
    const parts: Uint8Array<ArrayBuffer>[] = [];
    const reader = response.body?.getReader();
    for (let size = 0; reader;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > limit) {
            void reader.cancel().catch(() => undefined);
            throw new TooBig();
        }
        parts.push(value);
    }
    return new Blob(parts);
}

/** Requests a file and reads it as it arrives. The library only hands over a file once all of it is in memory. */
async function fetchFile(client: MatrixClient, path: string, { limit = Infinity, signal }: Within): Promise<Blob> {
    const response = await client.http.fetch(client.http.getUrl(path, undefined, "/_matrix/client/v1"), {
        headers: { Authorization: `Bearer ${client.getAccessToken() ?? ""}` },
        signal: AbortSignal.any([AbortSignal.timeout(LIMIT), ...(signal ? [signal] : [])]),
    });
    if (!response.ok) throw new sdk.MatrixError({}, response.status);
    return take(response, limit);
}

/** Downloads a file from the homeserver. Stops if it is larger than it may be, or takes too long. */
export async function download(client: MatrixClient, address: string, within: Within = {}): Promise<Blob> {
    const [, server, id] = /^mxc:\/\/([^/]+)\/([^/?#]+)$/.exec(address) ?? [];
    if (!server || !id) throw new Error("This message doesn't say where its file is.");
    const path = `/media/download/${encodeURIComponent(server)}/${encodeURIComponent(id)}`;
    return fetchFile(client, path, within).catch((e: unknown) => {
        throw e instanceof TooBig ? e : explain(e);
    });
}

/** The unstable and the proposed name of FLOE files in MSC4571. */
const FLOE = ["com.beeper.floe.v1", "v3"];
/** The error for a file that isn't what the sender uploaded. */
const damaged = () => new Error("This file is damaged or was changed on its way.");
/** The error for a file that came without usable keys. */
const unreadable = () => new Error("This file has unreadable encryption details.");

/** Decodes bytes that a message holds as text. */
function bytesOf(base64: unknown): Uint8Array<ArrayBuffer> {
    try {
        return Uint8Array.from(atob(str(base64) ?? "%"), (c) => c.charCodeAt(0));
    } catch {
        throw unreadable();
    }
}

/**
 * Fetches and unlocks a FLOE file. Every part of these files carries its own check, so the hash may be missing. One
 * that is there must be right.
 */
async function loadFloe(client: MatrixClient, file: Json, within?: Within): Promise<Uint8Array<ArrayBuffer>> {
    const [key, header] = [bytesOf(file.floe_key), bytesOf(file.floe_header)];
    const hash = obj(file.hashes).sha256;
    const wanted = hash === undefined ? undefined : bytesOf(hash);
    const data = new Uint8Array(await (await download(client, str(file.url) ?? "", within)).arrayBuffer());
    if (wanted) {
        const actual = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
        if (wanted.length !== actual.length || wanted.some((x, i) => x !== actual[i])) throw damaged();
    }
    return unlockFloe(key, header, data).catch(() => {
        throw damaged();
    });
}

/** Fetches a file and unlocks it. A changed file is refused: the library checks its hash, or the file checks itself. */
export async function load(client: MatrixClient, content: Json, part: Part, within?: Within): Promise<Blob> {
    if (typeof part === "object") {
        const picture = await load(client, linkPicture(content, part.link), "file", within);
        return picture.type.startsWith("image/") ? picture : new Blob([picture], { type: "image/jpeg" });
    }
    const info = obj(content.info);
    const small = part === "preview";
    const locked = small ? info.thumbnail_file : content.file;
    const mime = str(small ? obj(info.thumbnail_info).mimetype : info.mimetype)?.replace(/;.*/, "") ?? "";
    const otherwise = small ? "image/jpeg" : "application/octet-stream";
    const type = SHOWN.test(mime) ? mime : otherwise;
    if (locked === undefined) {
        return new Blob([await download(client, str(small ? info.thumbnail_url : content.url) ?? "", within)], {
            type,
        });
    }
    if (FLOE.includes(str(obj(locked).v) ?? "")) {
        return new Blob([await loadFloe(client, obj(locked), within)], { type });
    }
    const { url, ...keys } = obj(locked);
    if (!str(obj(keys.hashes).sha256)) throw new Error("This file has no integrity hash.");
    const data = new Uint8Array(await (await download(client, str(url) ?? "", within)).arrayBuffer());
    let attachment: EncryptedAttachment;
    try {
        attachment = new EncryptedAttachment(data, JSON.stringify(keys));
    } catch {
        throw unreadable();
    }
    let plain: Uint8Array;
    try {
        plain = Attachment.decrypt(attachment);
    } catch {
        throw damaged();
    } finally {
        // Its copy of the file is outside the page's own memory, so the browser may not notice it for a long time.
        attachment.free();
    }
    return new Blob([plain as Uint8Array<ArrayBuffer>], { type });
}

/** What an upload belongs to: whether its chat is encrypted, and what the guard asks as each request leaves. */
export interface Upload {
    guard: Pick<GuardState, "uploading">;
    encrypt: boolean;
    stop: Check;
}

/** Puts a file on Beeper's server and returns the part of the message that points to it. */
export async function upload(
    client: MatrixClient,
    data: ArrayBuffer,
    mime: string,
    { guard, encrypt, stop }: Upload,
): Promise<Json> {
    const put = async (body: BodyInit, type: string) => {
        const options = { prefix: "/_matrix/media/v3", headers: { "Content-Type": type }, localTimeoutMs: LIMIT };
        const r = await allowing(guard.uploading, body, stop, () =>
            client.http.authedRequest<{ content_uri: string }>(sdk.Method.Post, "/upload", undefined, body, options),
        );
        return r.content_uri;
    };
    if (!encrypt) return { url: await put(data, mime) };
    const locked = Attachment.encrypt(new Uint8Array(data));
    const keys = JSON.parse(locked.mediaEncryptionInfo ?? "{}") as Json;
    const body = locked.encryptedData as Uint8Array<ArrayBuffer>;
    locked.free();
    const url = await put(body, "application/octet-stream");
    return { file: { ...keys, url } };
}

/** The message type for each kind of file. Anything but a sticker is an ordinary message. */
const TYPES = { image: "m.image", video: "m.video", audio: "m.audio", voice: "m.audio", file: "m.file" } as const;
/** The event type of a sticker, which isn't an ordinary message like other files. */
export const STICKER = "m.sticker";

/** The message that carries an uploaded file. The body is the caption, or the name when there is none. */
export function fileContent(file: Media, caption: string, pointer: Json, small?: Small & { pointer: Json }): Json {
    const duration = file.seconds === undefined ? undefined : Math.round(file.seconds * 1000);
    return {
        ...(file.kind === "sticker" ? {} : { msgtype: TYPES[file.kind] }),
        body: caption || file.name,
        filename: file.name,
        info: {
            mimetype: file.mime,
            size: file.bytes,
            ...(file.width && file.height ? { w: file.width, h: file.height } : {}),
            ...(duration === undefined ? {} : { duration }),
            ...(file.kind === "video" && file.loops ? { "fi.mau.gif": true } : {}),
            ...(small
                ? {
                      thumbnail_info: { mimetype: "image/jpeg", w: small.width, h: small.height, size: small.bytes },
                      ...("file" in small.pointer
                          ? { thumbnail_file: small.pointer.file }
                          : { thumbnail_url: small.pointer.url }),
                  }
                : {}),
        },
        ...(file.kind === "voice"
            ? {
                  "org.matrix.msc3245.voice": {},
                  "org.matrix.msc1767.audio": {
                      duration,
                      waveform: file.levels?.map((l) => Math.round(Math.min(1, Math.max(0, l)) * 1024)) ?? [],
                  },
              }
            : {}),
        ...pointer,
    };
}
