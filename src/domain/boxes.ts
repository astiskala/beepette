/**
 * @file Finds and blanks places in files made of boxes within boxes: HEIC, AVIF, MP4 and QuickTime. Everything keeps
 * its position in the file, so the indexes inside it stay right.
 */

import { blankPlace } from "./exif.ts";

/** Bytes that can be changed in place. */
type Bytes = Uint8Array<ArrayBuffer>;

/** One box of a file: a length, a type of four letters, and what it holds. */
interface Box {
    type: string;
    /** Where the box starts, in bytes from the start of the file. */
    at: number;
    /** Where its contents start and end. */
    from: number;
    to: number;
}

/** Tells through `broken` when a box can't be right, so that whatever follows was missed. */
function* boxes(file: DataView, from: number, to: number, broken?: () => void): Generator<Box> {
    for (let at = from; at + 8 <= to;) {
        const short = file.getUint32(at);
        const long = short === 1;
        const size = long ? Number(file.getBigUint64(at + 8)) : short || to - at;
        if (size < 8 || at + size > to) broken?.();
        if (size < 8) return;
        const type = String.fromCharCode(...[4, 5, 6, 7].map((i) => file.getUint8(at + i)));
        yield { type, at, from: at + (long ? 16 : 8), to: Math.min(to, at + size) };
        at += size;
    }
}

/** Reads numbers one after another. */
class Reader {
    constructor(
        private readonly file: DataView,
        private at: number,
    ) {}
    /** Reads the next number, which takes up this many bytes. */
    next(bytes: number): number {
        let n = 0;
        for (let i = 0; i < bytes; i++) n = n * 256 + this.file.getUint8(this.at++);
        return n;
    }
}

/** The numbers of the items that hold EXIF, or text such as XMP. */
function described(file: DataView, list: Box): Map<number, "exif" | "text"> {
    const found = new Map<number, "exif" | "text">();
    const version = file.getUint8(list.from);
    for (const entry of boxes(file, list.from + (version ? 8 : 6), list.to)) {
        const read = new Reader(file, entry.from);
        const wide = read.next(4) >>> 24 > 2;
        const id = read.next(wide ? 4 : 2);
        read.next(2);
        const type = read.next(4);
        if (type === 0x45786966) found.set(id, "exif");
        if (type === 0x6d696d65) found.set(id, "text");
    }
    return found;
}

/** A run of bytes in the file. */
interface Part {
    from: number;
    length: number;
}

/** Where each item lies: in the file, or in the box beside the index. Undefined where this can't tell. */
function places(file: DataView, index: Box, beside: Box | undefined): Map<number, Part[] | undefined> {
    const found = new Map<number, Part[] | undefined>();
    const read = new Reader(file, index.from);
    const version = read.next(4) >>> 24;
    const sizes = read.next(2);
    const [offset, size, base, extra] = [sizes >> 12, (sizes >> 8) & 15, (sizes >> 4) & 15, sizes & 15];
    const count = read.next(version < 2 ? 2 : 4);
    const whole = { from: 0, to: file.byteLength };
    for (let i = 0; i < count; i++) {
        const id = read.next(version < 2 ? 2 : 4);
        const source = [whole, beside][version ? read.next(2) & 15 : 0];
        const elsewhere = read.next(2) !== 0;
        const start = (source?.from ?? 0) + read.next(base);
        const parts: Part[] = [];
        for (let left = read.next(2); left > 0; left--) {
            if (version) read.next(extra);
            const from = start + read.next(offset);
            // No length means the rest.
            parts.push({ from, length: read.next(size) || Math.max(0, (source?.to ?? 0) - from) });
        }
        const fits = parts.length > 0 && parts.every((p) => p.from + p.length <= (source?.to ?? 0));
        found.set(id, fits && !elsewhere ? parts : undefined);
    }
    return found;
}

/** Blanks the place in an EXIF record of a HEIC picture. Returns whether there was one. */
function cleanExif(data: Bytes): boolean {
    if (data.length <= 4) return false;
    const skip = 4 + new DataView(data.buffer, data.byteOffset).getUint32(0);
    if (skip < data.length) return blankPlace(data.subarray(skip));
    data.fill(0);
    return true;
}

/** What was done to a file. It is unsure when a place may be left. */
interface Work {
    copy: Bytes;
    file: DataView;
    changed: boolean;
    unsure: boolean;
}

/** Clears the descriptions stored beside a picture, and blanks the place in its EXIF record. */
function cleanPicture(work: Work, list: Box, index: Box | undefined, beside: Box | undefined): void {
    const { copy, file } = work;
    const where = index ? places(file, index, beside) : new Map<number, undefined>();
    for (const [id, kind] of described(file, list)) {
        const parts = where.get(id)?.map(({ from, length }) => copy.subarray(from, from + length));
        const [first] = parts ?? [];
        if (!parts || !first) work.unsure = true;
        else if (kind === "exif" && parts.length === 1) work.changed = cleanExif(first) || work.changed;
        else {
            // Which way up the picture is, is kept elsewhere, so a record in pieces can go as a whole.
            for (const part of parts) part.fill(kind === "text" ? 0x20 : 0);
            work.changed = true;
        }
    }
}

/** As free space, players pass over a box. */
function free(work: Work, b: Box): void {
    work.copy.set([0x66, 0x72, 0x65, 0x65], b.at + 4);
    work.copy.fill(0, b.from, b.to);
    work.changed = true;
}

/** The boxes that hold XMP, EXIF and IPTC, by the start of their ids. */
const DESCRIBED = [0xbe7acfcb, 0x4a706754, 0x33c7a4d2];

/** What a phone writes about a video, the place included, is in these. */
const describes = (file: DataView, b: Box): boolean =>
    b.type === "udta" ||
    b.type === "meta" ||
    (b.type === "uuid" && b.from + 4 <= b.to && DESCRIBED.includes(file.getUint32(b.from)));

/** Follows a path of box types down from a box. Undefined if any of them is missing. */
function inside(file: DataView, box: Box | undefined, ...path: string[]): Box | undefined {
    return path.reduce<Box | undefined>(
        (b, type) => b && [...boxes(file, b.from, b.to)].find((x) => x.type === type),
        box,
    );
}

/** Reads one of the numbers in a list, after its version. */
const numberAt = (file: DataView, b: Box, n: number): number => file.getUint32(b.from + 4 + n * 4);

/** The lists that say where a track's data lies. */
interface Lists {
    /** How many samples each run has. */
    groups: Box;
    sizes: Box;
    offsets: Box;
    /** The offsets take eight bytes each instead of four. */
    wide: boolean;
}

/** Finds those lists. Undefined if one is missing, or holds fewer entries than it says. */
function listsOf(file: DataView, track: Box): Lists | undefined {
    const table = inside(file, track, "mdia", "minf", "stbl");
    const [groups, sizes, short, long] = ["stsc", "stsz", "stco", "co64"].map((type) => inside(file, table, type));
    const offsets = short ?? long;
    if (!groups || !sizes || !offsets) return undefined;
    const u32 = (b: Box, n: number) => numberAt(file, b, n);
    const holds = (b: Box, head: number, count: number, size: number) => b.from + 4 + head * 4 + count * size <= b.to;
    if (!holds(groups, 1, u32(groups, 0), 12) || !holds(offsets, 1, u32(offsets, 0), short ? 4 : 8)) return undefined;
    if (!holds(sizes, 2, u32(sizes, 0) ? 0 : u32(sizes, 1), 4) || u32(groups, 0) < 1) return undefined;
    return { groups, sizes, offsets, wide: !short };
}

/** Where a track's data lies, one entry for each run of it. Undefined where its lists are missing. */
function samples(file: DataView, track: Box, media: Box[]): Part[] | undefined {
    const lists = listsOf(file, track);
    if (!lists) return undefined;
    const { groups, sizes, offsets, wide } = lists;
    const u32 = (b: Box, n: number) => numberAt(file, b, n);
    const found: Part[] = [];
    let [group, sample] = [0, 0];
    for (let chunk = 0; chunk < u32(offsets, 0); chunk++) {
        if (group + 1 < u32(groups, 0) && u32(groups, 1 + (group + 1) * 3) <= chunk + 1) group++;
        const count = u32(groups, 2 + group * 3);
        const same = u32(sizes, 0);
        let length = same * count;
        for (let i = 0; !same && i < count; i++) length += u32(sizes, 2 + sample + i);
        sample += count;
        if (sample > u32(sizes, 1)) return undefined;
        const from = wide ? Number(file.getBigUint64(offsets.from + 8 + chunk * 8)) : u32(offsets, 1 + chunk);
        if (!media.some((m) => from >= m.from && from + length <= m.to)) return undefined;
        found.push({ from, length });
    }
    return sample === u32(sizes, 1) ? found : undefined;
}

/** Whether a track holds timed records, such as places, instead of pictures or sound. */
const recordsPlaces = (file: DataView, track: Box): boolean => {
    const about = inside(file, track, "mdia", "hdlr");
    return about !== undefined && file.getUint32(about.from + 8) === 0x6d657461;
};

/** Action cameras and phones record where they are, along the way, in a track of its own. */
function cleanTrack(work: Work, track: Box, media: Box[]): void {
    const { copy, file } = work;
    if (recordsPlaces(file, track)) {
        const data = samples(file, track, media);
        for (const { from, length } of data ?? []) copy.fill(0, from, from + length);
        if (data) free(work, track);
        else work.unsure = true;
    } else {
        for (const b of boxes(file, track.from, track.to, () => (work.unsure = true))) {
            if (describes(file, b)) free(work, b);
        }
    }
}

/** Clears everything in a movie box that can tell where the video was made. */
function cleanMovie(work: Work, movie: Box, media: Box[]): void {
    const { file } = work;
    const all = [...boxes(file, movie.from, movie.to, () => (work.unsure = true))];
    // A packed movie box, or data spread over the file in pieces, isn't followed.
    const inPieces = all.some((b) => b.type === "mvex") && all.some((b) => b.type === "trak" && recordsPlaces(file, b));
    if (inPieces || all.some((b) => b.type === "cmov")) work.unsure = true;
    for (const b of all) {
        if (b.type === "trak") cleanTrack(work, b, media);
        else if (describes(file, b)) free(work, b);
    }
}

/** Goes through the outermost boxes of a file and clears whatever can hold a place. */
function cleanAll(work: Work): void {
    const { copy, file } = work;
    const all = [...boxes(file, 0, copy.length, () => (work.unsure = true))];
    const media = all.filter((b) => b.type === "mdat");
    for (const b of all) {
        // Four bytes for the version come first in a picture's.
        const parts = b.type === "meta" ? [...boxes(file, b.from + 4, b.to)] : [];
        const [list, index, beside] = ["iinf", "iloc", "idat"].map((type) => parts.find((x) => x.type === type));
        if (list) cleanPicture(work, list, index, beside);
        else if (b.type === "moov") cleanMovie(work, b, media);
        else if (b.type === "mpvd") {
            // The video of a motion photo is a file of its own.
            const { data, unsure } = cleanBoxes(copy.slice(b.from, b.to));
            copy.set(data, b.from);
            work.changed = true;
            work.unsure ||= unsure;
        } else if (describes(file, b)) free(work, b);
    }
}

/** Removes the place from a HEIC picture or an MP4 video. `unsure` means a part of it couldn't be followed. */
export function cleanBoxes(photo: Bytes): { data: Bytes; unsure: boolean } {
    const copy = photo.slice();
    const work: Work = { copy, file: new DataView(copy.buffer), changed: false, unsure: false };
    try {
        cleanAll(work);
    } catch (e) {
        // The file is cut short or damaged. What was found so far stays clean.
        if (!(e instanceof RangeError)) throw e;
        return { data: copy, unsure: true };
    }
    return { data: work.changed ? copy : photo, unsure: work.unsure };
}
