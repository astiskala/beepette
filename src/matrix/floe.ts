/**
 * @file Opens files locked with FLOE, the published format Beeper's bridges use for files they fetch from the network
 * later. The Matrix library doesn't know it yet. The browser's own AES-GCM and HMAC do the work, laid out as in
 * https://c2sp.org/FLOE and https://github.com/matrix-org/matrix-spec-proposals/pull/4571.
 */

/** The length of a segment in bytes, apart from the last one. */
const SEGMENT = 4096;
/** The length of the file's random start value in bytes. */
const IV = 32;
/** The length of the header's checksum in bytes. */
const TAG = 32;
/** AES-GCM-256, HKDF-Expand-SHA-384, segments of 4096 bytes and an IV of 32. Nothing else is accepted. */
const PARAMS = Uint8Array.of(0, 0, 0, 0, 0x10, 0, 0, 0, 0, 0x20);
/** Stands in place of the length in every segment but the last. */
const NOT_LAST = 0xffffffff;
/** The length, the nonce and the tag of a segment. */
const OVERHEAD = 4 + 12 + 16;
/** After this many segments the format changes keys. That is 4 GB, more than a page can hold. */
const MOST = 2 ** 20;
/** Segments handed to the browser at a time. */
const BATCH = 256;

/** Bytes that the browser's encryption accepts. */
type Bytes = Uint8Array<ArrayBuffer>;
/** The bytes of a plain text label. */
const ascii = (s: string) => new TextEncoder().encode(s);

/** Puts byte arrays one after another. */
function join(...parts: Uint8Array[]): Bytes {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
        out.set(p, at);
        at += p.length;
    }
    return out;
}

/** HKDF-Expand for up to 48 bytes, which is a single round of HMAC. */
async function expand(key: Bytes, info: Uint8Array, length: number): Promise<Bytes> {
    const hmac = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-384" }, false, ["sign"]);
    return new Uint8Array(await crypto.subtle.sign("HMAC", hmac, join(info, Uint8Array.of(1)))).slice(0, length);
}

/** Compares in the same time wherever the difference is, so timing gives nothing away. */
function same(a: Uint8Array, b: Uint8Array): boolean {
    let difference = a.length ^ b.length;
    for (const [i, x] of a.entries()) difference |= x ^ (b[i] ?? 0);
    return difference === 0;
}

/**
 * Decrypts a file. Rejects unless every part of it is there, in order and unchanged. The proposal leaves `aad` empty.
 */
export async function unlockFloe(key: Bytes, header: Bytes, body: Bytes, aad = new Uint8Array()): Promise<Bytes> {
    const iv = header.slice(PARAMS.length, PARAMS.length + IV);
    const derive = (from: Bytes, purpose: Uint8Array, length: number) =>
        expand(from, join(PARAMS, iv, purpose, aad), length);
    if (key.length !== 32 || header.length !== PARAMS.length + IV + TAG || !same(header.slice(0, 10), PARAMS)) {
        throw new Error("Unfamiliar FLOE header");
    }
    if (!same(await derive(key, ascii("HEADER_TAG:"), TAG), header.slice(-TAG))) throw new Error("Wrong FLOE key");
    const count = Math.ceil(body.length / SEGMENT);
    if (count < 1 || count > MOST) throw new Error("Wrong FLOE length");
    const message = await derive(key, ascii("MESSAGE_KEY:"), 48);
    const data = await derive(message, join(ascii("DEK:"), new Uint8Array(8)), 32);
    const aes = await crypto.subtle.importKey("raw", data, "AES-GCM", false, ["decrypt"]);

    const plain = new Uint8Array(Math.max(0, body.length - count * OVERHEAD));
    const open = async (n: number) => {
        const segment = body.subarray(n * SEGMENT, (n + 1) * SEGMENT);
        const last = n === count - 1;
        const length = segment.length < OVERHEAD ? -1 : new DataView(segment.buffer, segment.byteOffset).getUint32(0);
        if (length !== (last ? segment.length : NOT_LAST)) throw new Error("Wrong FLOE segment");
        const place = new Uint8Array(9);
        new DataView(place.buffer).setUint32(4, n);
        place[8] = last ? 1 : 0;
        const how = { name: "AES-GCM", iv: segment.subarray(4, 16), additionalData: place };
        plain.set(
            new Uint8Array(await crypto.subtle.decrypt(how, aes, segment.subarray(16))),
            n * (SEGMENT - OVERHEAD),
        );
    };
    for (let from = 0; from < count; from += BATCH) {
        await Promise.all(Array.from({ length: Math.min(BATCH, count - from) }, (_, i) => open(from + i)));
    }
    return plain;
}
