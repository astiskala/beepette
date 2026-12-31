/** @file Offers people while someone types an @ and a name. */

import { useId, useState, type KeyboardEvent, type RefObject } from "react";
import { queryAt, suggest } from "../domain/mentions.ts";
import type { Chat, Participant, Person } from "../domain/types.ts";

/** The most people to offer. */
const MOST = 6;
/** The id of an option in a list, so that the text box can point at it. */
export const optionId = (list: string, i: number) => `${list}-${i}`;

/** The people offered while someone types a mention, and how to pick one. */
export interface Mentions {
    /** The id of the list. */
    list: string;
    options: Participant[];
    active: number;
    /** What the text box needs while people are offered. */
    box: { "aria-activedescendant": string; "aria-controls": string } | object;
    /** Returns true when the key was used. */
    onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => boolean;
    onCaret: (at: number) => void;
    pick: (p: Person) => void;
}

/** Offers people from the chat while the person types an @ and a name. */
export function useMentions(
    input: RefObject<HTMLTextAreaElement | null>,
    chat: Chat | undefined,
    text: string,
    picked: Person[],
    onPick: (p: Person) => void,
): Mentions {
    const list = useId();
    const [caret, setCaret] = useState(0);
    const [index, setIndex] = useState(0);
    /** Where the @ is that the person closed the list for. */
    const [closed, setClosed] = useState<number>();
    const offered = chat?.group && chat.capabilities.formatting?.includes("mention");
    const at = offered ? queryAt(text, caret) : undefined;
    // The name just picked is finished, even when a longer one starts the same way.
    const finished = at && picked.some((p) => at.query.startsWith(`${p.name} `));
    const options = at && !finished && at.from !== closed ? suggest(chat?.participants ?? [], at.query, MOST) : [];
    const active = Math.min(index, options.length - 1);

    const pick = (p: Person) => {
        const el = input.current;
        if (!el || !at) return;
        onPick({ id: p.id, name: p.name });
        el.focus();
        el.setRangeText(`@${p.name} `, at.from, caret, "end");
        setCaret(el.selectionStart);
        setIndex(0);
        el.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const onKeyDown = (e: KeyboardEvent) => {
        const chosen = options[active];
        if (!chosen || e.nativeEvent.isComposing || e.shiftKey || e.metaKey || e.ctrlKey) return false;
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            setIndex((active + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
        } else if (e.key === "Enter" || e.key === "Tab") pick(chosen);
        else if (e.key === "Escape") setClosed(at?.from);
        else return false;
        e.preventDefault();
        e.stopPropagation();
        return true;
    };
    return {
        list,
        options,
        active,
        box: options.length ? { "aria-activedescendant": optionId(list, active), "aria-controls": list } : {},
        onKeyDown,
        onCaret: (next) => {
            setCaret(next);
            if (closed !== undefined && queryAt(input.current?.value ?? "", next)?.from !== closed) {
                setClosed(undefined);
            }
        },
        pick,
    };
}
