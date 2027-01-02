import { crc32 } from "node:zlib";
import { describe, expect, it } from "vitest";
import { cleaned, mayNamePlace } from "./photo.ts";

const withoutPlace = (photo: Uint8Array<ArrayBuffer>) => cleaned(photo).data;

/** Fills every secret byte, so a test can count what is left. */
const SECRET = 0xa7;
const text = (s: string) => [...new TextEncoder().encode(s)];
const segment = (marker: number, payload: number[]) => {
    const length = payload.length + 2;
    return [0xff, marker, length >> 8, length & 255, ...payload];
};
const jpeg = (...segments: number[][]) =>
    new Uint8Array([0xff, 0xd8, ...segments.flat(), 0xff, 0xda, 1, 2, 3, 0xff, 0xd9]);
const secrets = (photo: Uint8Array) => photo.filter((b) => b === SECRET).length;

type Entry = [tag: number, type: number, count: number, value: number];

/** An EXIF record. `lists` are placed one after another from byte 8, each with a link to the next list. */
function exif(lists: { entries: Entry[]; next?: number }[], little = true, secretsFrom = 200): number[] {
    const tiff = new DataView(new ArrayBuffer(260));
    tiff.setUint16(0, little ? 0x4949 : 0x4d4d);
    tiff.setUint16(2, 42, little);
    tiff.setUint32(4, 8, little);
    let at = 8;
    for (const { entries, next = 0 } of lists) {
        tiff.setUint16(at, entries.length, little);
        at += 2;
        for (const [tag, type, count, value] of entries) {
            tiff.setUint16(at, tag, little);
            tiff.setUint16(at + 2, type, little);
            tiff.setUint32(at + 4, count, little);
            tiff.setUint32(at + 8, value, little);
            at += 12;
        }
        tiff.setUint32(at, next, little);
        at += 4;
    }
    const bytes = new Uint8Array(tiff.buffer);
    bytes.fill(SECRET, secretsFrom, secretsFrom + 24);
    return segment(0xe1, [...text("Exif\0\0"), ...bytes]);
}
const upright: Entry = [0x0112, 3, 1, 6];
const latitude: Entry = [2, 5, 3, 200];
/** The first list ends at byte 38, where the list of places starts. */
const withPlace = (little = true) =>
    exif([{ entries: [upright, [0x8825, 4, 1, 38]] }, { entries: [latitude] }], little);
const xmp = segment(0xe1, [...text("http://ns.adobe.com/xap/1.0/\0<x exif:GPSLatitude='"), SECRET, ...text("'/>")]);

describe("removing where a photo was taken", () => {
    it.each([true, false])("blanks the place and keeps the rest, little-endian %s", (little) => {
        const before = jpeg(withPlace(little));
        const after = withoutPlace(before);
        expect(secrets(before)).toBe(24);
        expect(secrets(after)).toBe(0);
        expect(after.length).toBe(before.length);
        // The header, which way is up, and the picture itself.
        expect(after.slice(0, 34)).toEqual(before.slice(0, 34));
        expect(after.slice(-7)).toEqual(before.slice(-7));
    });
    it("returns the same bytes when there is no place", () => {
        for (const plain of [jpeg(), jpeg(exif([{ entries: [upright] }], true, 230)), new Uint8Array([1, 2, 3])]) {
            expect(withoutPlace(plain)).toBe(plain);
        }
    });
    it("looks in every record, not only the first", () => {
        const none = exif([{ entries: [upright] }], true, 300);
        expect(secrets(withoutPlace(jpeg(none, withPlace(), withPlace())))).toBe(0);
    });
    it("looks in the list that describes the thumbnail", () => {
        const second = exif([
            { entries: [upright], next: 26 },
            { entries: [[0x8825, 4, 1, 44]] },
            { entries: [latitude] },
        ]);
        expect(secrets(withoutPlace(jpeg(second)))).toBe(0);
    });
    it("stops at lists that link to each other", () => {
        const loop = jpeg(exif([{ entries: [upright], next: 8 }], true, 300));
        expect(withoutPlace(loop)).toBe(loop);
    });
    it("blanks XMP, its extension and IPTC, which can hold the place as text", () => {
        const more = segment(0xe1, [...text("http://ns.adobe.com/xmp/extension/\0"), SECRET]);
        const iptc = segment(0xed, [...text("Photoshop 3.0\0"), SECRET]);
        const before = jpeg(xmp, more, iptc);
        const after = withoutPlace(before);
        expect([secrets(before), secrets(after)]).toEqual([3, 0]);
        expect(after.length).toBe(before.length);
        expect(after.slice(-7)).toEqual(before.slice(-7));
    });
    it("cleans the extra pictures some cameras add after the first", () => {
        const both = new Uint8Array([...jpeg(), ...jpeg(withPlace(), xmp)]);
        expect(secrets(withoutPlace(both))).toBe(0);
    });
    it("finds a record after padding between segments", () => {
        expect(secrets(withoutPlace(jpeg([0xff, 0xff], withPlace())))).toBe(0);
    });
    it("blanks a damaged record that names a place, since another app may still read it", () => {
        const beyond = exif([{ entries: [upright, [0x8825, 4, 1, 5000]] }]);
        const cut = exif([{ entries: [upright, [0x8825, 4, 1, 38]] }, { entries: [[2, 5, 3, 5000]] }]);
        for (const bad of [beyond, cut]) expect(secrets(withoutPlace(jpeg(bad)))).toBe(0);
    });
    it("blanks a damaged record even if the damage comes before the place", () => {
        const long = exif([{ entries: [upright] }]);
        // The list claims more entries than the record has room for.
        long[4 + 6 + 8] = 99;
        expect(secrets(withoutPlace(jpeg(long)))).toBe(0);
    });
    it("keeps a record whose link to a next list is missing or leads nowhere", () => {
        const astray = jpeg(exif([{ entries: [upright], next: 9000 }]));
        const ended = jpeg(segment(0xe1, exif([{ entries: [upright] }]).slice(4, 4 + 6 + 22)));
        for (const photo of [astray, ended]) expect(withoutPlace(photo)).toBe(photo);
    });
    it.each<[string, { entries: Entry[] }[]]>([
        [
            "a list below another",
            [{ entries: [[330, 4, 1, 26]] }, { entries: [[0x8825, 4, 1, 44]] }, { entries: [latitude] }],
        ],
        [
            "the camera's settings",
            [{ entries: [[0x8769, 4, 1, 26]] }, { entries: [[0x8825, 4, 1, 44]] }, { entries: [latitude] }],
        ],
        ["XMP", [{ entries: [upright, [700, 1, 24, 200]] }]],
        ["IPTC", [{ entries: [[33723, 7, 24, 200]] }]],
        ["Photoshop's records", [{ entries: [[34377, 1, 24, 200]] }]],
    ])("finds the place inside EXIF in %s, and keeps the rest", (_, lists) => {
        const before = jpeg(exif(lists));
        const after = withoutPlace(before);
        expect([secrets(before), secrets(after)]).toEqual([24, 0]);
        expect(after.slice(0, 34)).toEqual(before.slice(0, 34));
    });
    it("doesn't fail on a file that is cut short", () => {
        const whole = jpeg(withPlace(), xmp);
        for (let n = 0; n < whole.length; n++) expect(withoutPlace(whole.slice(0, n)).length).toBe(n);
    });
});

const u32 = (n: number, little = false) => {
    const b = [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255];
    return little ? b.reverse() : b;
};
/** The record alone, without the JPEG segment around it. */
const tiff = () => withPlace().slice(10);

it("knows a file that can name a place by how it starts, whatever it is called", () => {
    const starts = (...b: (number | string)[]) =>
        mayNamePlace(new Uint8Array(b.flatMap((x) => (typeof x === "string" ? text(x) : x))));
    expect(starts(0xff, 0xd8, 0xff)).toBe(true);
    expect(starts(0, 0, 0, 24, "ftypheic")).toBe(true);
    expect(starts("RIFF", 1, 2, 3, 4, "WEBP")).toBe(true);
    expect(starts("RIFF", 1, 2, 3, 4, "WAVE")).toBe(false);
    expect(starts("%PDF-1.7")).toBe(false);
    expect(starts()).toBe(false);
});

describe("other kinds of picture", () => {
    const chunk = (type: string, data: number[]) => [
        ...u32(data.length),
        ...text(type),
        ...data,
        ...u32(crc32(new Uint8Array([...text(type), ...data]))),
    ];
    const png = (...chunks: number[][]) =>
        new Uint8Array([
            137,
            80,
            78,
            71,
            13,
            10,
            26,
            10,
            ...chunk("IHDR", [1, 2]),
            ...chunks.flat(),
            ...chunk("IEND", []),
        ]);
    it("cleans a PNG, and leaves it valid", () => {
        const before = png(
            chunk("eXIf", tiff()),
            chunk("iTXt", [...text("XML:com.adobe.xmp\0"), SECRET]),
            chunk("zTXt", [...text("Raw profile type exif\0"), SECRET]),
            chunk("tEXt", text("Title\0Cabin")),
            chunk("IDAT", [9, 9]),
        );
        const after = withoutPlace(before);
        expect([secrets(before), secrets(after)]).toEqual([26, 0]);
        // Every chunk still carries the right sum.
        const kinds: string[] = [];
        for (let at = 8; at < after.length;) {
            const view = new DataView(after.buffer);
            const length = view.getUint32(at);
            expect(view.getUint32(at + 8 + length)).toBe(crc32(after.subarray(at + 4, at + 8 + length)));
            kinds.push(new TextDecoder().decode(after.subarray(at + 4, at + 8)));
            at += 12 + length;
        }
        expect(kinds).toEqual(["IHDR", "eXIf", "tEXt", "IDAT", "IEND"]);
        const plain = png(chunk("IDAT", [9]));
        expect(withoutPlace(plain)).toBe(plain);
    });

    const part = (type: string, data: number[]) => [
        ...text(type),
        ...u32(data.length, true),
        ...data,
        ...(data.length % 2 ? [0] : []),
    ];
    const webp = (...parts: number[][]) => {
        const body = [...text("WEBP"), ...parts.flat()];
        return new Uint8Array([...text("RIFF"), ...u32(body.length, true), ...body]);
    };
    it("cleans a WebP", () => {
        const before = webp(
            part("VP8X", [0b1100, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
            part("VP8 ", [9, 9, 9]),
            part("EXIF", tiff()),
            part("XMP ", [SECRET]),
        );
        const after = withoutPlace(before);
        expect([secrets(before), secrets(after)]).toEqual([25, 0]);
        const kept = webp(part("VP8X", [0b1000, 0, 0, 0, 0, 0, 0, 0, 0, 0]), part("VP8 ", [9, 9, 9]));
        expect(after.subarray(8, kept.length)).toEqual(kept.subarray(8));
        expect(new DataView(after.buffer).getUint32(4, true)).toBe(after.length - 8);
    });
    it("doesn't fail on one that is cut short", () => {
        for (const whole of [png(chunk("eXIf", tiff())), webp(part("EXIF", tiff()), part("XMP ", [SECRET]))]) {
            for (let n = 0; n < whole.length; n++) expect(() => withoutPlace(whole.slice(0, n))).not.toThrow();
        }
    });

    const box = (type: string, ...inside: number[][]) => [
        ...u32(8 + inside.flat().length),
        ...text(type),
        ...inside.flat(),
    ];
    interface Item {
        id: number;
        type: string;
        /** Offset and length of each part. */
        parts: [number, number][];
        /** 0 counts from the start of the file, 1 from the box beside the index. */
        from?: number;
        elsewhere?: number;
    }
    const entry = ({ id, type }: Item) => box("infe", [2, 0, 0, 0, 0, id, 0, 0], text(type), [0]);
    const place = ({ id, parts, from = 0, elsewhere = 0 }: Item) => [
        0,
        id,
        0,
        from,
        0,
        elsewhere,
        0,
        parts.length,
        ...parts.flatMap(([at, length]) => [...u32(at), ...u32(length)]),
    ];
    const index = (items: Item[], beside: number[] = []) =>
        box(
            "meta",
            [0, 0, 0, 0],
            box("iinf", [0, 0, 0, 0, 0, items.length], ...items.map(entry)),
            box("iloc", [1, 0, 0, 0, 0x44, 0, 0, items.length], ...items.map(place)),
            ...(beside.length ? [box("idat", beside)] : []),
        );
    const HEIC = box("ftyp", text("heicmif1"));
    const record = () => [...u32(6), ...text("Exif\0\0"), ...tiff(), SECRET];
    /** A picture whose items lie in its data, at offsets counted from the start of that data. */
    const heic = (items: Item[], data: number[]) => {
        const start = HEIC.length + index(items).length + 8;
        const moved = items.map((i) => ({ ...i, parts: i.parts.map(([a, n]): [number, number] => [a + start, n]) }));
        return { photo: new Uint8Array([...HEIC, ...index(moved), ...box("mdat", data)]), start };
    };

    it("cleans HEIC and AVIF where their index says the records are", () => {
        const { photo, start } = heic(
            [
                { id: 1, type: "hvc1", parts: [[0, 2]] },
                { id: 2, type: "Exif", parts: [[2, 270]] },
                { id: 3, type: "mime", parts: [[272, 1]] },
            ],
            [9, 9, ...record()],
        );
        const { data, unsure } = cleaned(photo);
        expect([secrets(photo.slice(start)), secrets(data.slice(start)), unsure]).toEqual([25, 0, false]);
        expect(data.length).toBe(photo.length);
        expect(data.slice(0, start + 2)).toEqual(photo.slice(0, start + 2));
    });
    it("finds records kept beside the index, in several parts, or running to the end", () => {
        const beside = new Uint8Array([
            ...HEIC,
            ...index(
                [
                    { id: 2, type: "Exif", parts: [[1, 270]], from: 1 },
                    { id: 3, type: "mime", parts: [[271, 0]], from: 1 },
                ],
                [9, ...record(), SECRET],
            ),
        ]);
        const split = heic(
            [
                {
                    id: 2,
                    type: "Exif",
                    parts: [
                        [0, 100],
                        [100, 171],
                    ],
                },
            ],
            record(),
        ).photo;
        const open = heic([{ id: 3, type: "mime", parts: [[1, 0]] }], [9, SECRET, SECRET]).photo;
        for (const photo of [beside, split, open]) {
            expect(secrets(photo)).toBeGreaterThan(1);
            const { data, unsure } = cleaned(photo);
            expect([secrets(data), unsure, data.length]).toEqual([0, false, photo.length]);
        }
    });
    it("says so when it can't find a record", () => {
        const [at]: [number, number][] = [[0, 1]];
        const unsure = (item: Partial<Item>) =>
            cleaned(heic([{ id: 2, type: "Exif", parts: at ? [at] : [], ...item }], [SECRET]).photo).unsure;
        expect(unsure({ from: 2 })).toBe(true);
        expect(unsure({ elsewhere: 1 })).toBe(true);
        expect(unsure({ parts: [[5000, 4]] })).toBe(true);
        expect(unsure({ parts: [] })).toBe(true);
        // A part of the picture itself can be anywhere.
        expect(unsure({ from: 2, type: "hvc1" })).toBe(false);
        expect(cleaned(new Uint8Array([1, 2, 3])).unsure).toBe(false);
    });
    it("cleans the video inside a motion photo", () => {
        const video = [...box("ftyp", text("isom")), ...box("moov", box("udta", [SECRET]))];
        const photo = new Uint8Array([...HEIC, ...index([]), ...box("mpvd", video)]);
        expect([secrets(photo), secrets(withoutPlace(photo))]).toEqual([1, 0]);
    });
    it("cleans the descriptions of a video and leaves its picture", () => {
        const movie = box(
            "moov",
            box("mvhd", [1]),
            box("trak", box("tkhd", [2]), box("udta", [SECRET])),
            box("udta", box("loci", [SECRET])),
            box("meta", [SECRET]),
        );
        const before = new Uint8Array([...box("ftyp", text("isom")), ...box("mdat", [SECRET, 5]), ...movie]);
        const after = withoutPlace(before);
        expect(after.length).toBe(before.length);
        // Only the one in the picture data is left.
        expect([secrets(before), secrets(after)]).toEqual([4, 1]);
        expect(new TextDecoder("latin1").decode(after)).toMatch(/mvhd.*trak.*tkhd.*free.*free.*free/s);
        const plain = new Uint8Array([...box("ftyp", text("isom")), ...box("moov", box("mvhd", [1]))]);
        expect(withoutPlace(plain)).toBe(plain);
        for (let n = 0; n < before.length; n++) expect(() => withoutPlace(before.slice(0, n))).not.toThrow();
    });
    it("cleans descriptions outside the usual box, and old QuickTime files", () => {
        const xmp = [0xbe, 0x7a, 0xcf, 0xcb, 0x97, 0xa9, 0x42, 0xe8, 0x9c, 0x71, 0x99, 0x94, 0x91, 0xe3, 0xaf, 0xac];
        const other = Array<number>(16).fill(1);
        const movie = box(
            "moov",
            box("mvhd", [1]),
            box("uuid", xmp, [SECRET]),
            box("trak", box("uuid", xmp, [SECRET])),
        );
        const rest = [
            ...box("uuid", xmp, [SECRET]),
            ...box("udta", [SECRET]),
            ...box("meta", [0, 0, 0, 0], box("ID32", [SECRET])),
            ...movie,
        ];
        const kept = box("uuid", other, [5]);
        for (const first of [
            box("ftyp", text("qt  ")),
            box("wide"),
            box("free"),
            box("skip"),
            box("mdat", [1]),
            movie,
        ]) {
            const video = new Uint8Array([...first, ...rest, ...kept]);
            const { data, unsure } = cleaned(video);
            expect([secrets(data), unsure, data.length]).toEqual([0, false, video.length]);
            expect([...data.slice(-kept.length)]).toEqual(kept);
        }
    });
    const track = (kind: string, tables: number[][]) =>
        box(
            "trak",
            box("mdia", box("hdlr", [0, 0, 0, 0, 0, 0, 0, 0], text(kind)), box("minf", box("stbl", ...tables))),
        );
    const list = (type: string, ...n: number[]) => box(type, u32(0), ...n.map((x) => u32(x)));
    it("removes a track of places recorded along the way, with its data", () => {
        // Two chunks: two samples of 1 and 2 bytes, then one of 3.
        const tables = (first: number) => [
            list("stsc", 2, 1, 2, 1, 2, 1, 1),
            list("stsz", 0, 3, 1, 2, 3),
            list("stco", 2, first, first + 4),
        ];
        const data = [SECRET, SECRET, SECRET, 7, SECRET, SECRET, SECRET, 8];
        const start = box("ftyp", text("qt  ")).length + 8;
        const make = (kind: string, t: number[][], more: number[] = []) =>
            new Uint8Array([
                ...box("ftyp", text("qt  ")),
                ...box("mdat", data),
                ...box("moov", track("vide", tables(start)), track(kind, t), more),
            ]);
        const after = cleaned(make("meta", tables(start)));
        expect([[...after.data.slice(start, start + 8)], after.unsure]).toEqual([[0, 0, 0, 7, 0, 0, 0, 8], false]);
        expect(new TextDecoder("latin1").decode(after.data)).toMatch(/trak.*vide.*free/s);
        const same = [list("stsc", 1, 1, 3, 1), list("stsz", 1, 3), box("co64", u32(0), u32(1), u32(0), u32(start))];
        expect(secrets(cleaned(make("meta", same)).data)).toBe(3);
        expect(secrets(cleaned(make("soun", tables(start))).data)).toBe(6);
        // Lists that point outside the file's data, or don't add up, can't be trusted.
        const wrong = [
            [list("stsc", 1, 1, 3, 1), list("stsz", 1, 3), list("stco", 1, 99_999)],
            [list("stsc", 1, 1, 3, 1), list("stsz", 1, 3), list("stco", 1, 0)],
            [list("stsc", 1, 1, 1, 1), list("stsz", 0, 3, 1, 2, 3), list("stco", 1, start)],
            [list("stsc", 0), list("stsz", 1, 3), list("stco", 1, start)],
            [list("stsc", 1, 1, 3, 1), list("stsz", 0, 3), list("stco", 1, start)],
            [list("stsc", 1, 1, 3, 1), list("stsz", 1, 3), list("stco", 5, start)],
        ];
        expect(wrong.map((t) => cleaned(make("meta", t)).unsure)).toEqual(wrong.map(() => true));
        // A box that claims to be longer than what holds it hides what follows.
        const cut = make("vide", tables(start));
        new DataView(cut.buffer).setUint32(box("ftyp", text("qt  ")).length, 99_999);
        expect(cleaned(cut).unsure).toBe(true);
        // Its data can't be found, or lies in pieces this doesn't follow.
        expect(cleaned(make("meta", [])).unsure).toBe(true);
        expect(cleaned(make("meta", tables(start), box("mvex"))).unsure).toBe(true);
        expect(cleaned(make("vide", [], box("cmov"))).unsure).toBe(true);
    });
    it.each([true, false])(
        "warns of a place in a TIFF or raw photo, and leaves the file whole, little-endian %s",
        (l) => {
            const tiff = (segment: number[]) => new Uint8Array(segment.slice(10));
            const placed = tiff(withPlace(l));
            expect(mayNamePlace(placed.slice(0, 12))).toBe(true);
            expect(cleaned(placed)).toEqual({ data: placed, unsure: true });
            const plain = tiff(exif([{ entries: [upright] }], l));
            expect(cleaned(plain)).toEqual({ data: plain, unsure: false });
        },
    );
    it.each<[string, { entries: Entry[]; next?: number }[]]>([
        ["XMP", [{ entries: [upright, [700, 1, 9, 200]] }]],
        ["IPTC", [{ entries: [[33723, 7, 9, 200]] }]],
        ["Photoshop's records", [{ entries: [[34377, 1, 9, 200]] }]],
        ["a later list", [{ entries: [upright], next: 26 }, { entries: [[700, 1, 9, 200]] }]],
        ["the only list below another", [{ entries: [[330, 4, 1, 26]] }, { entries: [[700, 1, 9, 200]] }]],
        ["one of the lists below another", [{ entries: [[330, 4, 2, 60]] }]],
        ["a list outside the file", [{ entries: [upright], next: 9000 }]],
    ])("warns of a TIFF that may name a place in %s", (_, lists) => {
        const tiff = new Uint8Array(exif(lists).slice(10));
        // Where the case with several lists finds them: the first is empty, and the second lies outside the file.
        new DataView(tiff.buffer).setUint32(60, 100, true);
        new DataView(tiff.buffer).setUint32(64, 9000, true);
        expect(cleaned(tiff)).toEqual({ data: tiff, unsure: true });
    });
});
