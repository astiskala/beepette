/** @file Reads the GIFs that KLIPY finds, and picks the file that a network takes best. */

import { fitFile } from "./allowed.ts";
import type { Capabilities, Media } from "./types.ts";

/** One file of a GIF. */
interface GifFile {
    url: string;
    bytes: number;
}

/** A GIF to choose, in the sizes and formats it comes in. */
export interface Gif {
    id: string;
    /** What it shows, in KLIPY's words. */
    title: string;
    /** A small picture that moves. */
    moving: string;
    /** One that stands still, if there is one. */
    still: string | undefined;
    /** What can be sent, the best first. */
    clips: GifFile[];
    pictures: GifFile[];
}

/** One page of GIFs, in the order they came. */
export interface GifPage {
    gifs: Gif[];
    more: boolean;
}

/** A GIF's file to send. */
export type GifChoice = GifFile & Pick<Media, "kind" | "name" | "mime" | "loops">;

/** Anything from outside, as an object whose fields may hold anything. */
const fields = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? { ...v } : {});

/** One file of an answer. Undefined if it has no address on the web. */
function fileFrom(v: unknown): GifFile | undefined {
    const { url, size } = fields(v);
    return typeof url === "string" && url.startsWith("https://")
        ? { url, bytes: typeof size === "number" ? size : 0 }
        : undefined;
}

/** One GIF of an answer. Undefined if it lacks what is needed to show it. */
function gifFrom(v: unknown): Gif[] {
    const { slug, title, file } = fields(v);
    const sizes = fields(file);
    const of = (size: string, format: string) => fileFrom(fields(sizes[size])[format]);
    const moving = of("sm", "webp") ?? of("sm", "gif");
    if (typeof slug !== "string" || !moving) return [];
    // The largest size is seldom wider than the middle one, and can be several times as big.
    const all = (format: string) => ["md", "sm"].flatMap((size) => of(size, format) ?? []);
    return [
        {
            id: slug,
            title: typeof title === "string" && title ? title : "GIF",
            moving: moving.url,
            still: of("sm", "jpg")?.url,
            clips: all("mp4"),
            pictures: all("gif"),
        },
    ];
}

/** Reads an answer of KLIPY's search or trending list. Undefined if it isn't one. */
export function gifsFrom(answer: unknown): GifPage | undefined {
    const { result, data } = fields(answer);
    const { data: list, has_next: more } = fields(data);
    if (result !== true || !Array.isArray(list)) return undefined;
    return { gifs: list.flatMap(gifFrom), more: more === true };
}

/**
 * The file of a GIF to send on a network: a looping clip, a GIF picture, or else an ordinary video. Undefined if the
 * network takes none of them.
 */
export function choiceFor(gif: Gif, can: Capabilities): GifChoice | undefined {
    const clips = gif.clips.map((f) => ({ ...f, kind: "video" as const, name: `${gif.id}.mp4`, mime: "video/mp4" }));
    const pictures = gif.pictures.map((f) => ({
        ...f,
        kind: "image" as const,
        name: `${gif.id}.gif`,
        mime: "image/gif",
    }));
    const loops = clips.map((f) => ({ ...f, loops: true }));
    const fits = (f: GifChoice) => {
        const fit = fitFile(f, can, "");
        return fit.ok && fit.kind === f.kind && fit.loops === !!f.loops;
    };
    return [...loops, ...pictures, ...clips].find(fits);
}

/** Whether a network takes GIFs in any form that KLIPY has. */
export const takesGifs = (can: Capabilities): boolean => {
    const one = [{ url: "", bytes: 0 }];
    return !!choiceFor({ id: "", title: "", moving: "", still: undefined, clips: one, pictures: one }, can);
};
