import { ArrowUp, Check, CornerUpLeft, MessagesSquare, Pencil, TriangleAlert, X } from "lucide-react";
import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Conversation as Convo } from "../domain/inbox.ts";
import { bodyText } from "../domain/preview.ts";
import { threadId } from "../domain/threads.ts";
import type { Message } from "../domain/types.ts";
import type { Draft } from "../source/source.ts";
import { keepOpen } from "./archiveOnReply.ts";
import { ReadingFiles, Tray } from "./Attachments.tsx";
import { Spinner } from "./bits.tsx";
import { AttachButton, NewKinds } from "./ComposerButtons.tsx";
import { EmojiButton } from "./ComposerTools.tsx";
import { useSource } from "./data.ts";
import { MentionList } from "./Mentions.tsx";
import { hints, invitation } from "./outgoing.ts";
import { PlaceBadge, RoutePicker } from "./RoutePicker.tsx";
import { SessionContext } from "./session.ts";
import { useUi } from "./state.ts";
import { useTouch } from "./touch.ts";
import { addFiles } from "./tray.ts";
import { useComposer } from "./useComposer.ts";
import { useMentions } from "./useMentions.ts";
import { VoiceButton } from "./VoiceButton.tsx";

/** Stands in for the composer while this browser may not send. */
const Notice = ({ children }: { children: ReactNode }) => (
    <p className="border-t border-line px-6 py-2.5 text-center text-sm text-soft">{children}</p>
);

/** What is being replied to or edited, with a way out unless the composer is only for that. */
const Banner = ({
    icon,
    title,
    text,
    stop,
    onStop,
}: {
    icon: ReactNode;
    title: string;
    text: string;
    stop?: string;
    onStop?: () => void;
}) => (
    <div className="flex items-center gap-2 border-b border-line px-3 py-1.5 text-sm">
        <span className="shrink-0 text-soft">{icon}</span>
        <span className="line-clamp-2 min-w-0 flex-1 wrap-anywhere">
            <span className="font-medium">{title}</span> <span className="text-soft">{text}</span>
        </span>
        {onStop && (
            <button type="button" className="icon-btn size-6! touch:size-9!" aria-label={stop} onClick={onStop}>
                <X size={14} />
            </button>
        )}
    </div>
);

/** Shows which message is being edited or answered, with a way to stop that, or which one started the thread. */
function Bound({
    edit,
    reply,
    first,
    via,
    clearEdit,
    clearReply,
}: {
    edit: Message | undefined;
    reply: Message | undefined;
    /** The message that started the thread. */
    first: Message | undefined;
    /** Where a merged chat's reply goes, which may not be what the person chose for other messages. */
    via: string | undefined;
    clearEdit: () => void;
    clearReply: () => void;
}) {
    if (edit) {
        return (
            <Banner
                icon={<Pencil size={14} />}
                title="Editing"
                text={bodyText(edit.body)}
                stop="Cancel edit"
                onStop={clearEdit}
            />
        );
    }
    if (first) {
        return (
            <Banner
                icon={<MessagesSquare size={14} />}
                title={first.senderName}
                text={bodyText(first.body) || "An earlier message"}
            />
        );
    }
    return reply ? (
        <Banner
            icon={<CornerUpLeft size={14} />}
            title={via ? `Reply through ${via} to ${reply.senderName}` : reply.senderName}
            text={bodyText(reply.body) || "An earlier message"}
            stop="Cancel reply"
            onStop={clearReply}
        />
    ) : null;
}

/** What the person should know before sending. The text box is described by it. */
function Notes({ id, draft, via }: { id: string; draft: ReturnType<typeof useComposer>; via: string | undefined }) {
    const { text, files, target, label, reply, edit } = draft;
    const markers = useUi((s) => s.markers);
    const notes = target ? hints(text.trim(), files, target, label, markers) : [];
    return (
        <div id={id} className="px-3 text-xs text-soft">
            {reply && !edit && via && <span className="sr-only">Replies through {via}. </span>}
            {notes.map((n) => (
                <p key={n} className="pb-1">
                    {n}
                </p>
            ))}
        </div>
    );
}

/** Sends what was written, or saves the edit. */
function SendButton({ draft: { edit, why, ready, waits, send } }: { draft: ReturnType<typeof useComposer> }) {
    const touch = useTouch();
    return (
        <button
            type="button"
            aria-label={edit ? "Save edit" : "Send"}
            title={edit ? "Save edit" : why}
            disabled={!ready}
            // On a phone the keyboard goes away with the focus, and would come back for the next message.
            onMouseDown={(e) => touch && e.preventDefault()}
            onClick={send}
            className="grid size-8 touch:size-10 place-items-center rounded-lg bg-accent text-on-accent enabled:hover:brightness-110 enabled:active:brightness-95 disabled:bg-hover disabled:text-soft"
        >
            {waits && <Spinner size={18} />}
            {!waits && (edit ? <Check size={18} /> : <ArrowUp size={18} />)}
        </button>
    );
}

/** Where a composer stands. What is written in a thread is kept apart from what is written in its chat. */
const placeOf = (c: Convo, thread: Draft["thread"]) =>
    thread
        ? {
              id: threadId(thread.first.chatId, thread.first.id),
              box: "thread-composer",
              first: thread.first,
              sides: "px-3",
          }
        : { id: c.id, box: "composer", first: undefined, sides: "px-4 sm:px-6" };

/** What a screen reader calls the message box, with where a message goes. */
const nameOf = (c: Convo, inThread: boolean, place: string | undefined): string =>
    inThread ? `Reply in this thread${place ? ` on ${place}` : ""}` : `Message ${c.name}${place ? ` on ${place}` : ""}`;

/** Where messages are written, with everything that belongs to them. In a thread they can only go there. */
export function Composer({ c, thread }: { c: Convo; thread?: Draft["thread"] }) {
    const { id, box, first, sides } = placeOf(c, thread);
    const source = useSource();
    const [capturing, setRecording] = useState(false);
    const preparing = useUi((s) => !!s.preparingVoice[id]);
    const recording = capturing || preparing;
    const enterSends = useUi((s) => s.enterSends);
    useEffect(() => {
        if (capturing) keepOpen(c);
    }, [capturing, c]);
    const draft = useComposer(c, id, thread, recording);
    const { text, edit, reply, bound, route, target, changes, label, files, excess, clearEdit, clearReply } = draft;
    const via = c.merged && target ? label : undefined;
    const textSize = useUi((s) => s.textSize);
    const session = useContext(SessionContext);
    const input = useRef<HTMLTextAreaElement>(null);
    const mentions = useMentions(input, target, text, draft.people, draft.addPerson);

    useLayoutEffect(() => {
        const el = input.current;
        if (!el) return;
        el.style.height = "auto";
        el.style.height = `${el.scrollHeight}px`;
    }, [text, textSize]);

    if (changes === "unverified") {
        return (
            <Notice>
                Verify this browser to send messages.
                {session && (
                    <button
                        type="button"
                        className="ml-2 font-medium text-ink underline underline-offset-2 touch:-my-2 touch:min-h-10"
                        onClick={() => useUi.getState().set({ dialog: "verify" })}
                    >
                        Verify now
                    </button>
                )}
            </Notice>
        );
    }
    if (changes === "ended") return <Notice>This session has ended, so nothing can be sent from here.</Notice>;
    if (!route.ok && !route.canChoose && !bound) {
        return (
            <p className="flex items-center justify-center gap-2 border-t border-line px-6 py-3 text-sm text-soft">
                <TriangleAlert size={16} className="shrink-0 text-danger" /> {route.reason}
            </p>
        );
    }

    return (
        <div className={`pb-4 phone:px-2 phone:pb-2 ${sides}`}>
            <div className="mx-auto max-w-3xl rounded-xl border border-edge bg-panel focus-within:border-accent focus-within:ring-1 focus-within:ring-accent">
                <Bound
                    edit={edit?.message}
                    reply={reply}
                    first={first}
                    via={via}
                    clearEdit={clearEdit}
                    clearReply={clearReply}
                />
                <ReadingFiles convo={id} />
                {files.length > 0 && <Tray convo={id} files={files} />}
                <MentionList mentions={mentions} />
                <textarea
                    ref={input}
                    {...mentions.box}
                    id={box}
                    rows={1}
                    value={text}
                    aria-label={nameOf(c, !!thread, target && label)}
                    aria-describedby={`${box}-notes`}
                    enterKeyHint={enterSends ? "send" : "enter"}
                    placeholder={invitation(files, !!thread)}
                    onChange={(e) => {
                        draft.setText(e.target.value);
                        if (target) source.typing(target.id, !!e.target.value.trim());
                        mentions.onCaret(e.target.selectionStart);
                    }}
                    onSelect={(e) => mentions.onCaret(e.currentTarget.selectionStart)}
                    onPaste={(e) => {
                        const pasted = [...e.clipboardData.files];
                        if (!pasted.length || edit) return;
                        e.preventDefault();
                        void addFiles(id, pasted);
                    }}
                    onKeyDown={(e) => mentions.onKeyDown(e) || draft.onKeyDown(e)}
                    className="message-text block max-h-[min(12.5rem,max(2.5rem,22dvh))] w-full resize-none bg-transparent px-3 pt-2.5 pb-1 outline-none placeholder:text-soft"
                />
                <Notes id={`${box}-notes`} draft={draft} via={via} />
                <div className="flex flex-wrap items-center gap-1 px-2 pb-2">
                    <AttachButton convo={id} disabled={!!edit || !target?.capabilities.files} />
                    <EmojiButton box={input} convo={id} chat={edit ? undefined : target} />
                    {!bound && !recording && <NewKinds c={c} chat={target} place={label} />}
                    <div className="flex min-w-0 flex-auto flex-wrap items-center gap-1">
                        {draft.canPick ? (
                            <RoutePicker c={c} target={target} />
                        ) : (
                            <span className="flex min-h-7 max-w-full min-w-0 wrap-anywhere items-center gap-1.5 px-2 text-sm text-soft">
                                {target && <PlaceBadge chat={target} />}
                                {route.ok ? label : route.reason}
                            </span>
                        )}
                        {excess > 0 && (
                            <span className="text-xs font-medium text-danger">
                                {excess} characters too long for {label}
                            </span>
                        )}
                        <span className="ml-auto flex items-center gap-1">
                            {!edit && target && (
                                <VoiceButton
                                    key={target.id}
                                    convo={id}
                                    chat={target}
                                    place={label}
                                    onRecording={setRecording}
                                />
                            )}
                            <SendButton draft={draft} />
                        </span>
                    </div>
                </div>
            </div>
        </div>
    );
}
