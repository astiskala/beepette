/** @file Blanks the place in EXIF records, which every kind of picture can carry. */

/** Bytes that can be changed in place. */
type Bytes = Uint8Array<ArrayBuffer>;

/** The EXIF tag of the entry that points to the list with the place. */
const GPS = 0x8825;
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

/** Reads numbers from an EXIF record in the byte order that it was written in. */
function reader(tiff: Bytes) {
    const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
    const little = view.getUint16(0) === 0x4949;
    return { u16: (at: number) => view.getUint16(at, little), u32: (at: number) => view.getUint32(at, little) };
}
