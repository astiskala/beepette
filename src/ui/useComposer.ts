import { useEffect, type KeyboardEvent } from "react";
import { allowedFor, fitFile } from "../domain/allowed.ts";
import type { Conversation as Convo } from "../domain/inbox.ts";
import { resolveRoute } from "../domain/route.ts";
import type { Message, Person } from "../domain/types.ts";
import type { Source } from "../source/source.ts";
import { memberName, useInbox, useSnapshot, useSource } from "./data.ts";
import { startEdit } from "./messageTools.ts";
import { sendAll } from "./sending.ts";
import { omit, useUi, type Attached } from "./state.ts";
import { useNow } from "./useNow.ts";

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
    const newest = mine.sort((a, b) => b.last.at - a.last.at)[0];
    return newest && allowedFor(newest.last, newest.chat, true, Date.now()).edit ? newest.last : undefined;
}

/** Keeps what is being written on one network, whatever arrives meanwhile. */
function useHeld(c: Convo, writing: boolean, target: string | undefined) {
    useEffect(() => {
        const { held, routes } = useUi.getState();
        const now = held[c.id];
        if (!writing && now) useUi.setState({ held: omit(held, c.id) });
        if (writing && !now && c.merged && target && !routes[c.id])
            useUi.setState({ held: { ...held, [c.id]: target } });
    }, [c.id, c.merged, writing, target]);
}

/** Where a message would go now. An edit or a reply is bound to the chat of its message. */
function useRoute(c: Convo, bound: Message | undefined) {
    const held = useUi((s) => s.held[c.id]);
    const chosen = useUi((s) => s.routes[c.id]) ?? held;
    const preferred = useUi((s) => s.preferred[c.id]);
    const sent = useUi((s) => s.sentOn[c.id]);
    const now = useNow();
    const route = resolveRoute(c, {
        now,
        ...(preferred ? { preferredChatId: preferred } : {}),
        ...(sent ? { sent } : {}),
        ...(bound ? { replyToChatId: bound.chatId } : {}),
        ...(chosen ? { chosenChatId: chosen } : {}),
    });
    return { route, target: route.ok ? c.chats.find((x) => x.id === route.chatId) : undefined };
}

/** The words, reply, edit and route this conversation holds, and where a message would go. */
function useDraft(c: Convo, recording: boolean) {
    const draft = useUi((s) => s.drafts[c.id] ?? "");
    const edit = useUi((s) => s.edits[c.id]);
    const reply = useUi((s) => s.replies[c.id]);
    const picked = useUi((s) => s.people[c.id]) ?? NOBODY;
    const attached = useUi((s) => s.attached[c.id]) ?? NO_FILES;
    const reading = useUi((s) => (s.reading[c.id] ?? 0) > 0);
    const bound = edit?.message ?? reply;
    const { route, target } = useRoute(c, bound);
    useHeld(c, !!draft.trim() || attached.length > 0 || reading || recording, bound ? undefined : target?.id);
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

/** Whether a key press sends. Shift always starts a new line, and Ctrl or Cmd always sends. */
const isSend = (e: KeyboardEvent, enterSends: boolean): boolean =>
    e.key === "Enter" && !e.shiftKey && (enterSends || e.metaKey || e.ctrlKey);

/** Everything the composer can do, apart from how it looks. */
export function useComposer(c: Convo, recording: boolean) {
    const source = useSource();
    const { dir } = useInbox();
    const { changes } = useSnapshot();
    const enterSends = useUi((s) => s.enterSends);
    const draft = useDraft(c, recording);
    const { text, people, edit, reply, attached, reading, route, target } = draft;
    const clearReply = () => useUi.setState((s) => ({ replies: omit(s.replies, c.id) }));
    const clearEdit = () => useUi.setState((s) => ({ edits: omit(s.edits, c.id) }));
    const setText = (value: string) =>
        useUi.setState((s) =>
            edit
                ? { edits: { ...s.edits, [c.id]: { ...edit, text: value } } }
                : { drafts: { ...s.drafts, [c.id]: value } },
        );
    const addPerson = (p: Person) =>
        useUi.setState((s) =>
            edit
                ? { edits: { ...s.edits, [c.id]: { ...edit, people: [...edit.people, p] } } }
                : { people: { ...s.people, [c.id]: [...(s.people[c.id] ?? []), p] } },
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
        sendAll(source, c, {
            chat: target,
            text: words,
            reply: edit ? undefined : reply,
            edits: edit?.message,
            files,
            people,
        });
    };
    const why = !route.ok ? route.reason : changes === "on" ? `Send on ${label}` : "Connecting";

    const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
        if (e.nativeEvent.isComposing) return;
        const mark = (e.metaKey || e.ctrlKey) && !e.shiftKey && { b: "**", i: "*", e: "`" }[e.key];
        if (isSend(e, enterSends)) {
            e.preventDefault();
            send();
        } else if (e.key === "Escape") {
            if (edit) clearEdit();
            else if (reply) clearReply();
            else e.currentTarget.blur();
            e.stopPropagation();
        } else if (e.key === "ArrowUp" && !recording && !text && !attached.length) {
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
