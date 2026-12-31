import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { Emoji } from "emojibase-data/en/compact.json?picker";
import { QUICK, toned } from "../domain/emoji.ts";
import { Waiting } from "./bits.tsx";
import { useUi } from "./state.ts";
import { useTouch } from "./touch.ts";

/** How many emoji are in a row, which the arrow keys up and down skip. */
const COLUMNS = 8;
/** The most emoji to show at once. A search finds the others. */
const MOST = 160;
/**
 * A grid to find and pick an emoji. `only` limits the choice to what the network accepts. `verb` says what a pick does.
 */
export function EmojiPicker({
    only,
    verb = "React with",
    onPick,
}: {
    only?: string[] | undefined;
    verb?: string;
    onPick: (key: string) => void;
}) {
    const [all, setAll] = useState<Emoji[]>([]);
    const [query, setQuery] = useState("");
    const tone = useUi((s) => s.skinTone);
    const touch = useTouch();
    /** The emoji in the person's skin tone, unless the network only takes the plain one. */
    const dress = (emoji: string, skins?: Emoji["skins"]) => {
        const best = toned(emoji, tone, skins);
        return !only || only.includes(best) ? best : emoji;
    };
    const grid = useRef<HTMLDivElement>(null);
    useEffect(() => {
        let on = true;
        void import("emojibase-data/en/compact.json?picker").then(
            (list) => on && setAll(list.default),
            () => undefined,
        );
        return () => {
            on = false;
        };
    }, []);
    const shown = useMemo(() => {
        const allowed = only && new Set(only);
        const q = query.trim().toLocaleLowerCase();
        const hits: Emoji[] = [];
        for (const e of all) {
            if (allowed && !allowed.has(e.unicode)) continue;
            if (!q || e.words.includes(q)) hits.push(e);
            if (hits.length === MOST) break;
        }
        return hits;
    }, [all, only, query]);
    const move = (e: KeyboardEvent) => {
        const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: COLUMNS, ArrowUp: -COLUMNS }[e.key];
        const buttons = [...(grid.current?.querySelectorAll("button") ?? [])];
        const i = buttons.findIndex((b) => b === document.activeElement);
        if (step === undefined || (i < 0 && step !== COLUMNS)) return;
        e.preventDefault();
        if (i + step < 0) grid.current?.parentElement?.querySelector("input")?.focus();
        else buttons[i < 0 ? 0 : Math.min(i + step, buttons.length - 1)]?.focus();
    };
    return (
        /* eslint-disable-next-line jsx-a11y-x/no-static-element-interactions --
           Arrow keys move between the emoji, which are ordinary buttons. */
        <div className="w-76 p-2 phone:w-full" onKeyDown={move}>
            <div className="mb-2 flex gap-1 border-b border-line pb-2">
                {QUICK.filter((k) => !only || only.includes(k))
                    .map((k) => dress(k))
                    .map((k) => (
                        <button
                            key={k}
                            type="button"
                            aria-label={`${verb} ${k}`}
                            onClick={() => onPick(k)}
                            className="grid h-9 touch:h-11 flex-1 place-items-center rounded-md text-xl hover:bg-hover"
                        >
                            {k}
                        </button>
                    ))}
            </div>
            <input
                // On a phone the keyboard would cover the emoji.
                autoFocus={!touch}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Find an emoji"
                placeholder="Find an emoji"
                className="field mb-2"
            />
            <div
                ref={grid}
                className={`grid grid-cols-8 content-start overflow-y-auto [scrollbar-width:thin] ${only ? "max-h-56" : "h-56"}`}
            >
                {shown.map((e) => (
                    <button
                        key={e.unicode}
                        type="button"
                        title={e.label}
                        aria-label={e.label}
                        onClick={() => onPick(dress(e.unicode, e.skins))}
                        className="grid aspect-square place-items-center rounded-md text-xl hover:bg-hover"
                    >
                        {dress(e.unicode, e.skins)}
                    </button>
                ))}
                {!shown.length && (
                    <p className="col-span-full py-4 text-center text-sm text-soft">
                        {all.length ? "No emoji found" : <Waiting>Loading</Waiting>}
                    </p>
                )}
            </div>
        </div>
    );
}
