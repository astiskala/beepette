import { expect, test } from "vitest";
import { choiceFor, gifsFrom, takesGifs } from "./gifs.ts";
import type { Capabilities } from "./types.ts";

const at = (name: string, size = 1000) => ({ url: `https://static.klipy.com/${name}`, width: 9, height: 9, size });
const hello = {
    slug: "hello-1",
    title: "Hello",
    file: {
        md: { mp4: at("md.mp4", 3000), gif: at("md.gif", 9000) },
        sm: { mp4: at("sm.mp4"), gif: at("sm.gif", 2000), webp: at("sm.webp"), jpg: at("sm.jpg") },
    },
};
const answer = (data: unknown[], more = false) => ({ result: true, data: { data, has_next: more } });
const gif = () => gifsFrom(answer([hello]))!.gifs[0]!;
const can = (files: Capabilities["files"]) => ({ files: files ?? {} }) as Capabilities;
const rule = (types: string[], maxBytes?: number) => ({ types, caption: true, ...(maxBytes ? { maxBytes } : {}) });

test("reads KLIPY's list in its order, without entries that can't be shown", () => {
    const insecure = { ...hello, file: { sm: { webp: { url: "http://static.klipy.com/x.webp" } } } };
    const found = gifsFrom(answer([{ ...hello, slug: "b", title: "" }, { slug: "no-file" }, insecure, hello], true));
    expect(found?.more).toBe(true);
    expect(found?.gifs.map((g) => [g.id, g.title])).toEqual([
        ["b", "GIF"],
        ["hello-1", "Hello"],
    ]);
    expect(gif()).toMatchObject({
        moving: "https://static.klipy.com/sm.webp",
        still: "https://static.klipy.com/sm.jpg",
    });
});

test("never passes a moving picture off as a still one", () => {
    const file = { sm: { webp: at("sm.webp") } };
    expect(gifsFrom(answer([{ ...hello, file }]))?.gifs[0]?.still).toBeUndefined();
});

test("doesn't take a refusal for an empty list", () => {
    expect(gifsFrom({ result: false, errors: { message: ["The provided API key is invalid."] } })).toBeUndefined();
    expect(gifsFrom("<html>")).toBeUndefined();
});

test("picks the file a network takes: a loop, else a GIF picture, else a video", () => {
    const pick = (files: Capabilities["files"]) => {
        const c = choiceFor(gif(), can(files));
        return c && [c.name, c.loops ?? false, c.bytes];
    };
    expect(pick({ gif: rule(["video/mp4", "image/gif"]), image: rule(["image/*"]) })).toEqual([
        "hello-1.mp4",
        true,
        3000,
    ]);
    expect(pick({ gif: rule(["image/gif"]), video: rule(["video/mp4"]) })).toEqual(["hello-1.gif", false, 9000]);
    expect(pick({ image: rule(["image/*"], 2000) })).toEqual(["hello-1.gif", false, 2000]);
    expect(pick({ video: rule(["video/mp4"]) })).toEqual(["hello-1.mp4", false, 3000]);
    expect(pick({ file: rule(["*/*"]) })).toBeUndefined();
    expect([takesGifs(can({ image: rule(["image/gif"]) })), takesGifs(can({ image: rule(["image/png"]) }))]).toEqual([
        true,
        false,
    ]);
    expect(takesGifs({})).toBe(false);
});
