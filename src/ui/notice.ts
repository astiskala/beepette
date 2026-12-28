/** @file Short messages to the person, and the words for what went wrong. */

import { useUi, type UiState } from "./state.ts";

/** Shows a short message at the bottom, if wanted with a button to undo something or to try it again. */
export const say = (text: string, act: Omit<NonNullable<UiState["toast"]>, "text"> = {}): void =>
    useUi.getState().set({ toast: { text, ...act } });

/** The words of an error that were written for the person, or other words if it has none. */
export const wordsOf = (e: unknown, otherwise: string): string => (e instanceof Error ? e.message : otherwise);

/** Says what went wrong, followed by the reason if there is one. */
export const withReason = (text: string, e: unknown): string => (e instanceof Error ? `${text} ${e.message}` : text);

/** Puts the cursor in the message box of the chat or of the open thread, if there is one. */
export const focusComposer = (of: "chat" | "thread" = "chat"): void =>
    document.getElementById(of === "chat" ? "composer" : "thread-composer")?.focus();

/** Opens the settings at the part that says what works and what doesn't. */
export const showTroubleshooting = (): void =>
    useUi.getState().set({ dialog: "settings", settingsAt: "troubleshooting" });

/** Undoes the last change, for as long as the message about it offers that. Returns true if there was one. */
export function undoLast(): boolean {
    const { toast, set } = useUi.getState();
    if (!toast?.undo) return false;
    // Before the action, which may have something to say itself.
    set({ toast: undefined });
    toast.undo();
    return true;
}
