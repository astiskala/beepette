/**
 * @file Removes places from pictures made of a row of named chunks: PNG and WebP. Chunks of text that can name a place
 * are left out.
 */

import { blankPlace } from "./exif.ts";

/** Bytes that can be changed in place. */
type Bytes = Uint8Array<ArrayBuffer>;

/** Turns bytes into text, one character for each byte. */
const latin = (b: Uint8Array) => String.fromCharCode(...b);
/** A view for reading numbers from exactly these bytes. */
const viewOf = (b: Bytes) => new DataView(b.buffer, b.byteOffset, b.byteLength);
/** Comes before an EXIF record in JPEG, and in some WebP files too. */
const EXIF_NAME = "Exif\0\0";

/** Puts pieces of a file back together. */
function joined(parts: Bytes[]): Bytes {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
        out.set(p, at);
        at += p.length;
    }
    return out;
}

/** The CRC-32 of every single byte, which the checksum of a whole chunk is made from. */
const SUMS = Uint32Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c;
});
/** The checksum that PNG keeps with every chunk. */
const crc = (data: Uint8Array) => ~data.reduce((c, b) => (SUMS[(c ^ b) & 255] ?? 0) ^ (c >>> 8), -1) >>> 0;

/** The names under which editors store XMP, EXIF and IPTC as text. */
const PLACED = /^(?:XML:com\.adobe\.xmp|Raw profile type )/;

/** Removes the place and the descriptions from a PNG picture. */
export function cleanPng(photo: Bytes): Bytes {
    const copy = photo.slice();
    const view = viewOf(copy);
    const kept = [copy.subarray(0, 8)];
    let changed = false;
    let at = 8;
    while (at + 12 <= copy.length) {
        const end = Math.min(copy.length, at + 12 + view.getUint32(at));
        const chunk = copy.subarray(at, end);
        const type = latin(chunk.subarray(4, 8));
        const drop = /^[izt][TE][Xx]t$/.test(type) && PLACED.test(latin(chunk.subarray(8, 40)));
        if (type === "eXIf" && blankPlace(chunk.subarray(8, -4))) {
            view.setUint32(end - 4, crc(chunk.subarray(4, -4)));
            changed = true;
        }
        if (drop) changed = true;
        else kept.push(chunk);
        at = end;
    }
    return changed ? joined([...kept, copy.subarray(at)]) : photo;
}

/** Says in the header that there is XMP. */
const HAS_XMP = 0b100;

/** Removes the place and the descriptions from a WebP picture. */
export function cleanWebp(photo: Bytes): Bytes {
    const copy = photo.slice();
    const view = viewOf(copy);
    const kept = [copy.subarray(0, 12)];
    let changed = false;
    let at = 12;
    while (at + 8 <= copy.length) {
        const size = view.getUint32(at + 4, true);
        const end = Math.min(copy.length, at + 8 + size + (size % 2));
        const chunk = copy.subarray(at, end);
        const type = latin(chunk.subarray(0, 4));
        const data = chunk.subarray(8);
        // Some apps repeat the name JPEG gives the record.
        const named = latin(data.subarray(0, 6)) === EXIF_NAME;
        if (type === "EXIF" && blankPlace(data.subarray(named ? 6 : 0))) changed = true;
        if (type === "VP8X" && data.length) data[0] = (data[0] ?? 0) & ~HAS_XMP;
        if (type === "XMP ") changed = true;
        else kept.push(chunk);
        at = end;
    }
    if (!changed) return photo;
    const out = joined([...kept, copy.subarray(at)]);
    viewOf(out).setUint32(4, out.length - 8, true);
    return out;
}
