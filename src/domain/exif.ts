/** @file Blanks the place in EXIF records, which every kind of picture can carry. */

/** Bytes that can be changed in place. */
type Bytes = Uint8Array<ArrayBuffer>;

/** The EXIF tag of the entry that points to the list with the place. */
const GPS = 0x8825;
/** The tags of XMP, IPTC and Photoshop's records in a TIFF file, which can hold the place as text. */
const TEXTS = [700, 33723, 34377];
/** The tags of the entries that point to further lists: a raw photo's full picture, and the camera's settings. */
const BELOW = [330, 0x8769];
/** Bytes per value for each EXIF type, starting at type 1. */
const SIZES = [1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];

/** One entry of a list: its tag, and where in the record it starts. */
interface Entry {
    tag: number;
    at: number;
}

/** Where the lists start that an entry points to. Read one by one, since a damaged record can claim billions. */
function* listsBelow({ u32 }: ReturnType<typeof reader>, at: number): Generator<number> {
    const count = u32(at + 4);
    const from = count > 1 ? u32(at + 8) : at + 8;
    for (let i = 0; i < count; i++) yield u32(from + i * 4);
}

/**
 * Goes through the entries of every list in a record: the photo's own, its thumbnail's, and those below another. Throws
 * a `RangeError` at a list that isn't all there. With `lenient` it passes over one that would start outside the record,
 * which no app can read.
 */
function* entriesOf(tiff: Bytes, lenient = false): Generator<Entry> {
    const read = reader(tiff);
    const { u16, u32 } = read;
    const lists = new Set([u32(4)]);
    // A set also gives what is added to it on the way, and each list only once.
    for (const list of lists) {
        if (!list || (lenient && list + 2 > tiff.length)) continue;
        const end = list + 2 + u16(list) * 12;
        for (let at = list + 2; at < end; at += 12) {
            const tag = u16(at);
            yield { tag, at };
            if (BELOW.includes(tag)) for (const below of listsBelow(read, at)) lists.add(below);
        }
        if (!lenient || end + 4 <= tiff.length) lists.add(u32(end));
    }
}

/**
 * Blanks the place in an EXIF record, given from its byte order mark on, and the records in it that can hold the place
 * as text. Returns whether anything was blanked.
 */
export function blankPlace(tiff: Bytes): boolean {
    let found = false;
    try {
        for (const { tag, at } of entriesOf(tiff, true)) {
            if (tag === GPS) blankList(tiff, reader(tiff).u32(at + 8));
            else if (TEXTS.includes(tag)) blankValue(tiff, at);
            else continue;
            found = true;
        }
    } catch (e) {
        if (!(e instanceof RangeError)) throw e;
        // Another app may read more of a damaged record than this does, so none of it can stay.
        tiff.fill(0);
        return true;
    }
    return found;
}

/**
 * Whether a TIFF file may say where it was made: it has a list with the place or a record that can hold it as text, or
 * a part of it can't be followed.
 */
export function mayHoldPlace(tiff: Bytes): boolean {
    try {
        for (const { tag } of entriesOf(tiff)) if (tag === GPS || TEXTS.includes(tag)) return true;
        return false;
    } catch (e) {
        if (!(e instanceof RangeError)) throw e;
        return true;
    }
}

/** Overwrites what an entry points to with zeros, or what it holds itself if that is short. */
function blankValue(tiff: Bytes, at: number): void {
    const { u16, u32 } = reader(tiff);
    const size = (SIZES[u16(at + 2) - 1] ?? 1) * u32(at + 4);
    const from = size > 4 ? u32(at + 8) : at + 8;
    if (from + size > tiff.length) throw new RangeError("A value lies outside the record");
    tiff.fill(0, from, from + size);
}

/** Overwrites one list of EXIF entries with zeros, along with the values they point to. */
function blankList(tiff: Bytes, list: number): void {
    const end = list + 2 + reader(tiff).u16(list) * 12;
    for (let at = list + 2; at < end; at += 12) blankValue(tiff, at);
    // An empty list is still valid.
    tiff.fill(0, list, end);
}

/** Reads numbers from an EXIF record in the byte order that it was written in. */
function reader(tiff: Bytes) {
    const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
    const little = view.getUint16(0) === 0x4949;
    return { u16: (at: number) => view.getUint16(at, little), u32: (at: number) => view.getUint32(at, little) };
}
