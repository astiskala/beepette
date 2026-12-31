/** @file Goes to a day in the open chat. */

import { useEffect, useRef } from "react";
import type { Conversation } from "../domain/inbox.ts";
import { messageOn, type Day } from "../domain/timeline.ts";
import { openAt } from "./actions.ts";
import { dateName } from "./format.ts";
import { useUi, type Jump, type UiState } from "./state.ts";
import type { Loaded } from "./useTarget.ts";

/** How often to load older messages before asking whether to go on. Each time brings up to 40 for a chat. */
const MOST = 50;

/** Starts on the way to a day, or goes on after a pause. */
export function goToDay(c: Conversation, day: Day): void {
    if (useUi.getState().selected === c.id) useUi.setState({ jump: { convo: c.id, day }, target: undefined });
}

/** What to say about a day without messages, going by which message is shown instead. */
const NOTES = {
    day: undefined,
    after: (day: string) => `No messages on ${day}. These are the next ones.`,
    before: (day: string) => `No messages on ${day}. This is the last one before it.`,
    start: (_: string, first: string) => `Beeper has no messages from before ${first} in this chat.`,
};

/** What is loaded of a chat. */
type Page = Omit<Loaded, "loadOlder"> & { blank: boolean };

/** What to do next on the way to a day, after loading older messages `loads` times. */
export function nextStep(
    day: Day,
    { messages, hasOlder, loading, failed, blank }: Page,
    loads: number,
): NonNullable<ReturnType<typeof messageOn>> | "wait" | "load" | "pause" | "failed" | "empty" {
    if (loading) return "wait";
    // A chat of a merged one that has shown nothing yet could still have messages from that day.
    const found = blank ? undefined : messageOn(day, messages, hasOlder);
    if (found) return found;
    if (!hasOlder) return "empty";
    // A failure from before doesn't count.
    if (failed && loads) return "failed";
    return loads < MOST ? "load" : "pause";
}

/**
 * Loads older messages of the open chat until the day that the person asked for is there, and goes to its first one.
 * Until then they stay where they are reading. Whatever was loaded stays when they stop it.
 */
export function useJump(c: Conversation, page: Page & Pick<Loaded, "loadOlder">): void {
    const jump = useUi((s) => (s.jump?.convo === c.id ? s.jump : undefined));
    const count = useRef<{ jump: Jump | undefined; loads: number }>({ jump: undefined, loads: 0 });
    useEffect(() => {
        if (!jump || jump.paused) return;
        if (count.current.jump !== jump) count.current = { jump, loads: 0 };
        const { day } = jump;
        const step = nextStep(day, page, count.current.loads);
        const stop = (toast: UiState["toast"]) => useUi.setState({ jump: undefined, toast });
        if (step === "load") {
            count.current.loads++;
            page.loadOlder();
        } else if (step === "pause") useUi.setState({ jump: { ...jump, paused: true } });
        else if (step === "empty") stop({ text: "There are no messages in this chat." });
        else if (step === "failed") {
            stop({
                text: `Couldn't load the messages back to ${dateName(day.from)}.`,
                again: () => goToDay(c, day),
            });
        } else if (step !== "wait") {
            const { message, fits } = step;
            const text = NOTES[fits]?.(dateName(day.from), dateName(message.at));
            openAt(c, { chatId: message.chatId, id: message.id });
            if (text) useUi.setState({ toast: { text } });
        }
    }, [c, jump, page]);
}
