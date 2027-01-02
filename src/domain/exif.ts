/** @file Blanks the place in EXIF records, which every kind of picture can carry. */

/** Bytes that can be changed in place. */
type Bytes = Uint8Array<ArrayBuffer>;

/** The EXIF tag of the entry that points to the list with the place. */
const GPS = 0x8825;
/** The tags of XMP, IPTC and Photoshop's records in a TIFF file, which can hold the place as text. */
const TEXTS = [700, 33723, 34377];
/** The TIFF tag of the entry that points to further lists, such as those of a raw photo's full picture. */
const BELOW = 330;
/** Bytes per value for each EXIF type, starting at type 1. */
const SIZES = [1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];

/** Blanks the place in an EXIF record, given from its byte order mark on. Returns whether there was one. */
export function blankPlace(tiff: Bytes): boolean {
    let found = false;
    try {
        const { u16, u32 } = reader(tiff);
        const seen = new Set<number>();
        // Lists follow one another: the photo's own, then its thumbnail's.
        for (let list = u32(4); list && !seen.has(list);) {
            seen.add(list);
            const end = list + 2 + u16(list) * 12;
            for (let entry = list + 2; entry < end; entry += 12) {
                if (u16(entry) !== GPS) continue;
                found = true;
                blankList(tiff, u32(entry + 8));
            }
            list = u32(end);
        }
    } catch (e) {
        if (!(e instanceof RangeError)) throw e;
        // Another app may read more of a damaged record than this does.
        if (found) tiff.fill(0);
    }
    return found;
}

/** Where the lists start that an entry points to. Read one by one, since a damaged record can claim billions. */
function* listsBelow({ u32 }: Reader, entry: number): Iterable<number> {
    const count = u32(entry + 4);
    const from = count > 1 ? u32(entry + 8) : entry + 8;
    for (let i = 0; i < count; i++) yield u32(from + i * 4);
}

/** Whether a list of a TIFF file has the place or a record that can hold it as text. Throws at a damaged one. */
function namesPlace(read: Reader): boolean {
    const { u16, u32 } = read;
    const lists = new Set([u32(4)]);
    // A set also gives what is added to it on the way, and each list only once.
    for (const list of lists) {
        if (!list) continue;
        const end = list + 2 + u16(list) * 12;
        for (let entry = list + 2; entry < end; entry += 12) {
            const tag = u16(entry);
            if (tag === GPS || TEXTS.includes(tag)) return true;
            if (tag === BELOW) for (const below of listsBelow(read, entry)) lists.add(below);
        }
        lists.add(u32(end));
    }
    return false;
}

/**
 * Whether a TIFF file may say where it was made: it has a list with the place or a record that can hold it as text, or
 * a part of it can't be followed.
 */
export function mayHoldPlace(tiff: Bytes): boolean {
    try {
        return namesPlace(reader(tiff));
    } catch (e) {
        if (!(e instanceof RangeError)) throw e;
        return true;
    }
}

/** Overwrites one list of EXIF entries with zeros, along with the values they point to. */
function blankList(tiff: Bytes, list: number): void {
    const { u16, u32 } = reader(tiff);
    const end = list + 2 + u16(list) * 12;
    for (let entry = list + 2; entry < end; entry += 12) {
        const size = (SIZES[u16(entry + 2) - 1] ?? 1) * u32(entry + 4);
        const value = u32(entry + 8);
        if (size > 4 && value + size > tiff.length) throw new RangeError("A value lies outside the record");
        if (size > 4) tiff.fill(0, value, value + size);
    }
    // An empty list is still valid.
    tiff.fill(0, list, end);
}

/** Reads a number of two or four bytes at a place in a record. */
type Reader = Record<"u16" | "u32", (at: number) => number>;

/** Reads numbers from an EXIF record in the byte order that it was written in. */
function reader(tiff: Bytes): Reader {
    const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
    const little = view.getUint16(0) === 0x4949;
    return { u16: (at: number) => view.getUint16(at, little), u32: (at: number) => view.getUint32(at, little) };
}
