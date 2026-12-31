/**
 * @file Removes where a photo or video was made, before it is sent. Cameras store the place in EXIF, and editors repeat
 * it as text in XMP and IPTC. The picture and the rest of EXIF, such as which way is up, are untouched.
 */

import { cleanBoxes } from "./boxes.ts";
import { cleanPng, cleanWebp } from "./chunks.ts";
import { blankPlace, mayHoldPlace } from "./exif.ts";

/** Bytes that can be changed in place. */
type Bytes = Uint8Array<ArrayBuffer>;

/** The bytes of a marker that is written as text. */
const bytes = (s: string) => new TextEncoder().encode(s);
/** How the EXIF record of a JPEG starts. */
const EXIF = { marker: 0xe1, name: bytes("Exif\0\0") };
/** How the XMP and IPTC records of a JPEG start. Only descriptions are lost with these, so they go as a whole. */
const TEXTS = [
    { marker: 0xe1, name: bytes("http://ns.adobe.com/xap/1.0/\0") },
    { marker: 0xe1, name: bytes("http://ns.adobe.com/xmp/extension/\0") },
    { marker: 0xed, name: bytes("Photoshop 3.0\0") },
];

/** Removes the place and the descriptions from a JPEG picture. */
function cleanJpeg(photo: Bytes): Bytes {
    const copy = photo.slice();
    let changed = false;
    // Some cameras add more pictures after the first, each with its own records, so this looks through the whole file.
    // Picture data can't be mistaken for a record, because a 0xff in it is always followed by 0 or a restart marker.
    for (let at = copy.indexOf(0xff); at >= 0; at = copy.indexOf(0xff, at + 1)) {
        const is = ({ marker, name }: { marker: number; name: Uint8Array }) =>
            copy[at + 1] === marker && name.every((b, i) => copy[at + 4 + i] === b);
        const record = copy.subarray(at + 4, at + 2 + (copy[at + 2] ?? 0) * 256 + (copy[at + 3] ?? 0));
        if (TEXTS.some(is)) {
            record.fill(0);
            changed = true;
        } else if (is(EXIF)) changed = blankPlace(record.subarray(EXIF.name.length)) || changed;
    }
    return changed ? copy : photo;
}

/** A file after cleaning. */
interface Cleaned {
    data: Bytes;
    /** The place may still be in there, somewhere this can't reach. */
    unsure: boolean;
}

/** Wraps a cleaner that follows every part of its format, so it is never unsure. */
const sure = (clean: (photo: Bytes) => Bytes) => (photo: Bytes) => ({ data: clean(photo), unsure: false });

/**
 * Looks for a place in a TIFF picture, which most raw photos are too. The whole file is one EXIF record, and XMP can lie
 * anywhere in it, so nothing is changed.
 */
const checkTiff = (photo: Bytes): Cleaned => ({ data: photo, unsure: mayHoldPlace(photo) });

/** Each format that can name a place, with the bytes that give it away and where they are. */
const KINDS: { at: number; mark: Uint8Array; clean: (photo: Bytes) => Cleaned }[] = [
    { at: 0, mark: new Uint8Array([0xff, 0xd8]), clean: sure(cleanJpeg) },
    { at: 0, mark: new Uint8Array([0x89, 0x50, 0x4e, 0x47]), clean: sure(cleanPng) },
    { at: 8, mark: bytes("WEBP"), clean: sure(cleanWebp) },
    ...["II*\0", "MM\0*"].map((s) => ({ at: 0, mark: bytes(s), clean: checkTiff })),
    // HEIC, AVIF and MP4 start with the first, and QuickTime with any of them.
    ...["ftyp", "moov", "mdat", "wide", "free", "skip"].map((s) => ({ at: 4, mark: bytes(s), clean: cleanBoxes })),
];

/** Recognises a picture's format by its first bytes, whatever its name says. */
const kindOf = (photo: Uint8Array) => KINDS.find(({ at, mark }) => mark.every((b, i) => photo[at + i] === b));

/** Whether a file that starts with these 12 bytes is of a kind that can say where it was made. */
export const mayNamePlace = (start: Uint8Array): boolean => kindOf(start) !== undefined;

/** Removes the place from a photo or video. Gives back the same bytes when there is nothing to remove. */
export const cleaned = (photo: Bytes): Cleaned => kindOf(photo)?.clean(photo) ?? { data: photo, unsure: false };
