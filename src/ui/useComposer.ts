import { useEffect, type KeyboardEvent } from "react";
import { allowedFor, fitFile } from "../domain/allowed.ts";
import type { Conversation as Convo } from "../domain/inbox.ts";
import type { Message, Person } from "../domain/types.ts";
import type { Draft, Source } from "../source/source.ts";
import { memberName, useInbox, useSnapshot, useSource } from "./data.ts";
import { startEdit } from "./messageTools.ts";
import { sendAll } from "./sending.ts";
import { omit, useUi, type Attached } from "./state.ts";
import { useRoute } from "./useRoute.ts";

const NO_FILES: Attached[] = [];
const NOBODY: Person[] = [];

/** Puts a marker such as `**` around the selected words, or twice where the cursor is. */
function wrap(el: HTMLTextAreaElement, mark: string): void {
    const { selectionStart: from, selectionEnd: to, value } = el;
    // Typing it in keeps the browser's undo working.
    el.focus();
    el.setRangeText(mark + value.slice(from, to) + mark, from, to, "end");
    el.setSelectionRange(from + mark.length, to + mark.length);
    el.dispatchEvent(new Event("input", { bubbles: true }));
}

/** The person's newest message, if the network still lets them change it. */
function lastEditable(source: Source, c: Convo): Message | undefined {
    const mine = c.chats.flatMap((chat) => {
        const last = source.page(chat.id).messages.findLast((m) => m.mine && m.body.kind !== "deleted");
        return last ? [{ last, chat }] : [];
    });
    const newest = mine.toSorted((a, b) => b.last.at - a.last.at)[0];
    return newest && allowedFor(newest.last, newest.chat, true, Date.now()).edit ? newest.last : undefined;
}

/** Keeps what is being written on one network, whatever arrives meanwhile. */
function useHeld(c: Convo, id: string, writing: boolean, target: string | undefined) {
    useEffect(() => {
        const { held, routes } = useUi.getState();
        const now = held[id];
        if (!writing && now) useUi.setState({ held: omit(held, id) });
        if (writing && !now && c.merged && target && !routes[id]) useUi.setState({ held: { ...held, [id]: target } });
    }, [id, c.merged, writing, target]);
}

/** The words, reply, edit and route held under this name, and where a message would go. */
function useDraft(c: Convo, id: string, thread: Draft["thread"], recording: boolean) {
    const draft = useUi((s) => s.drafts[id] ?? "");
    const edit = useUi((s) => s.edits[id]);
    const reply = useUi((s) => s.replies[id]);
    const picked = useUi((s) => s.people[id]) ?? NOBODY;
    const attached = useUi((s) => s.attached[id]) ?? NO_FILES;
    const reading = useUi((s) => (s.reading[id] ?? 0) > 0);
    const bound = edit?.message ?? reply ?? thread?.first;
    const { route, target } = useRoute(c, bound);
    useHeld(c, id, !!draft.trim() || attached.length > 0 || reading || recording, bound ? undefined : target?.id);
    return {
        text: edit?.text ?? draft,
        // On another network the same person has another address, so those picked elsewhere don't count.
        people: edit?.people ?? picked.filter((p) => target?.participants.some((x) => x.id === p.id)),
        edit,
        reply,
        reading,
        attached: edit ? NO_FILES : attached,
        bound,
        route,
        target,
    };
}

/** What goes around the chosen words for each key that formats, together with Ctrl or Cmd. */
const MARKS: Record<string, string> = { b: "**", i: "*", e: "`", "shift+x": "~~" };

/** Whether a key press sends. Shift always starts a new line, and Ctrl or Cmd always sends. */
const isSend = (e: KeyboardEvent, enterSends: boolean): boolean =>
    e.key === "Enter" && !e.shiftKey && (enterSends || e.metaKey || e.ctrlKey);

/** Everything the composer of a conversation, or of a thread in it, can do, apart from how it looks. */
export function useComposer(c: Convo, id: string, thread: Draft["thread"], recording: boolean) {
    const source = useSource();
    const { dir } = useInbox();
    const { changes } = useSnapshot();
    const enterSends = useUi((s) => s.enterSends);
    const draft = useDraft(c, id, thread, recording);
    const { text, people, edit, reply, attached, reading, route, target } = draft;
    const clearReply = () => useUi.setState((s) => ({ replies: omit(s.replies, id) }));
    const clearEdit = () => useUi.setState((s) => ({ edits: omit(s.edits, id) }));
    const setText = (value: string) =>
        useUi.setState((s) =>
            edit ? { edits: { ...s.edits, [id]: { ...edit, text: value } } } : { drafts: { ...s.drafts, [id]: value } },
        );
    const addPerson = (p: Person) =>
        useUi.setState((s) =>
            edit
                ? { edits: { ...s.edits, [id]: { ...edit, people: [...edit.people, p] } } }
                : { people: { ...s.people, [id]: [...(s.people[id] ?? []), p] } },
        );
    const label = target ? memberName(target, c, dir) : "Choose a network";
    const files = attached.map((file) => ({
        file,
        fit: target ? fitFile(file.info, target.capabilities, label) : ({ ok: false, reason: "" } as const),
    }));
    const words = text.trim();
    const limit = target?.capabilities.maxTextLength;
    const excess = limit === undefined ? 0 : words.length - limit;
    const something = !!words || (files.length > 0 && !edit);
    const ready =
        changes === "on" && !reading && !recording && something && excess <= 0 && files.every((f) => f.fit.ok);
    /** It can go as soon as Beepette has caught up. */
    const waits = changes === "starting" && something;
    const to = target?.id;
    // Leaving the chat, or picking another network, ends it.
    useEffect(() => {
        if (!to) return;
        return () => {
            source.typing(to, false);
        };
    }, [source, to]);
    const send = () => {
        if (!target || !ready) return;
        source.typing(target.id, false);
        sendAll(source, c, id, {
            chat: target,
            text: words,
            reply: edit ? undefined : reply,
            thread,
            edits: edit?.message,
            files,
            people,
        });
    };
    const sends = changes === "on" ? `Send on ${label}` : "Connecting";
    const why = route.ok ? sends : route.reason;

    const isEmpty = !recording && !text && !attached.length;
    const onEscape = (e: KeyboardEvent<HTMLTextAreaElement>) => {
        // In a thread it closes that.
        if (thread) return;
        if (edit) clearEdit();
        else if (reply) clearReply();
        else e.currentTarget.blur();
        e.stopPropagation();
    };
    const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
        if (e.nativeEvent.isComposing) return;
        const mark = (e.metaKey || e.ctrlKey) && MARKS[(e.shiftKey ? "shift+" : "") + e.key.toLowerCase()];
        if (isSend(e, enterSends)) {
            e.preventDefault();
            send();
        } else if (e.key === "Escape") onEscape(e);
        else if (e.key === "ArrowUp" && !e.altKey && !thread && isEmpty) {
            const last = lastEditable(source, c);
            if (!last) return;
            e.preventDefault();
            startEdit(c.id, last);
        } else if (mark && target?.capabilities.formatting?.length && useUi.getState().markers) {
            e.preventDefault();
            wrap(e.currentTarget, mark);
        }
    };

    return {
        ...draft,
        changes,
        label,
        files,
        excess,
        ready: ready && !!target,
        waits,
        canPick: c.merged && !draft.bound && !recording,
        why,
        send,
        setText,
        addPerson,
        clearEdit,
        clearReply,
        onKeyDown,
    };
}
