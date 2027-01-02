/** @file The GIF tab beside the emoji, and the logo KLIPY asks for. */

import { useEffect, useRef, useState, type UIEvent } from "react";
import type { Gif } from "../domain/gifs.ts";
import { Waiting } from "./bits.tsx";
import logo from "./klipy.svg";
import { findGifs } from "./klipy.ts";
import { wordsOf } from "./notice.ts";
import { useTouch } from "./touch.ts";
import { useStill } from "./useStill.ts";

/** How long to wait for the next letter before searching, in milliseconds. */
const PAUSE = 400;
/** How close to the end of the list the next GIFs are asked for, in pixels. */
const NEAR = 300;

/** What was found for some words so far. */
interface Found {
    words: string;
    gifs: Gif[];
    /** The pages that are in the list. */
    pages: number;
    more: boolean;
}

/** Finds GIFs for these words, and more of them each time `next` is called. */
function useGifs(words: string) {
    const [found, setFound] = useState<Found>();
    const [wanted, setWanted] = useState({ words, page: 1, attempt: 0 });
    const [problem, setProblem] = useState<string>();
    // Other words start from the first page again, also when they were searched before.
    if (wanted.words !== words) {
        setWanted({ words, page: 1, attempt: 0 });
        setProblem(undefined);
    }
    const { page, attempt } = wanted;
    useEffect(() => {
        const stop = new AbortController();
        const ask = async () => {
            try {
                const { gifs, more } = await findGifs(words, page, stop.signal);
                setProblem(undefined);
                setFound((f) => ({
                    words,
                    gifs: page > 1 && f?.words === words ? [...f.gifs, ...gifs] : gifs,
                    pages: page,
                    more,
                }));
            } catch (e) {
                if (!stop.signal.aborted) {
                    setProblem(e instanceof TypeError ? "KLIPY can't be reached." : wordsOf(e, "KLIPY didn't answer."));
                }
            }
        };
        const timer = setTimeout(() => void ask(), words && page === 1 ? PAUSE : 0);
        return () => {
            clearTimeout(timer);
            stop.abort();
        };
    }, [words, page, attempt]);
    const now = found?.words === words ? found : undefined;
    return {
        gifs: now?.gifs ?? [],
        problem,
        loading: !problem && now?.pages !== page,
        next: () => now?.more && now.pages === page && setWanted({ words, page: page + 1, attempt }),
        retry: () => {
            setProblem(undefined);
            setWanted({ words, page, attempt: attempt + 1 });
        },
    };
}

/** KLIPY's own "Powered by" logo, which comes in black and in white. This draws it in whichever the theme needs. */
export const PoweredByKlipy = () => (
    <span
        role="img"
        aria-label="Powered by KLIPY"
        className="mr-1 ml-auto aspect-[2336/397] h-4 self-center bg-ink"
        style={{ mask: `url("${logo}") center / contain no-repeat` }}
    />
);

/** A GIF to choose. Its title stands in when it has no picture that stands still. */
function Choice({ gif, still }: { gif: Gif; still: boolean }) {
    const src = still ? gif.still : gif.moving;
    return src ? (
        <img src={src} alt="" loading="lazy" className="size-full object-cover" />
    ) : (
        <span className="line-clamp-3 px-2 text-sm text-soft">{gif.title}</span>
    );
}

/** Finds and picks a GIF. Popular ones show until the person types. */
export function GifPicker({ onPick }: { onPick: (gif: Gif) => void }) {
    const [query, setQuery] = useState("");
    const { gifs, problem, loading, next, retry } = useGifs(query.trim());
    const list = useRef<HTMLDivElement>(null);
    const still = useStill();
    const touch = useTouch();
    const onScroll = ({ currentTarget: el }: UIEvent) => {
        if (el.scrollHeight - el.scrollTop - el.clientHeight < NEAR) next();
    };
    return (
        <div className="p-2">
            <input
                autoFocus={!touch}
                value={query}
                onChange={(e) => {
                    setQuery(e.target.value);
                    list.current?.scrollTo(0, 0);
                }}
                aria-label="Search KLIPY"
                // KLIPY asks for these words.
                placeholder="Search KLIPY"
                className="field mb-2"
            />
            <div
                ref={list}
                onScroll={onScroll}
                // As tall as the emoji with the quick ones above them, so that the panel keeps its size.
                className="grid h-[calc(17.25rem+1px)] touch:h-[calc(17.75rem+1px)] grid-cols-2 content-start gap-1.5 overflow-y-auto [scrollbar-width:thin]"
            >
                {gifs.map((gif, i) => (
                    <button
                        // The same GIF can come again on a later page.
                        key={`${gif.id} ${i}`}
                        type="button"
                        title={gif.title}
                        aria-label={gif.title}
                        onClick={() => onPick(gif)}
                        className="h-24 overflow-hidden rounded-md bg-hover hover:brightness-110"
                    >
                        <Choice gif={gif} still={still} />
                    </button>
                ))}
                <div role="status" className="col-span-full text-center text-sm text-soft">
                    {loading && (
                        <p className="py-4">
                            <Waiting>Loading</Waiting>
                        </p>
                    )}
                    {!loading && !problem && !gifs.length && <p className="py-4">No GIFs found</p>}
                    {problem && (
                        <p className="py-4">
                            {problem}{" "}
                            <button type="button" className="font-medium text-ink underline" onClick={retry}>
                                Try again
                            </button>
                        </p>
                    )}
                </div>
            </div>
        </div>
    );
}
