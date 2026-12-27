/** @file Polls: how they look in a chat, how to vote, and the dialog that makes one. */

import { Check, Plus, X } from "lucide-react";
import { useRef, useState } from "react";
import { choose, pollProblem } from "../domain/polls.ts";
import type { Chat, Message, Poll, PollOption } from "../domain/types.ts";
import { sendIn } from "./archiveOnReply.ts";
import { useSnapshot, useSource } from "./data.ts";
import { Modal } from "./Modal.tsx";
import { say, withReason, wordsOf } from "./notice.ts";

/** Puts a number of votes in words. */
const votes = (n: number) => `${n} ${n === 1 ? "vote" : "votes"}`;

/** An answer in a poll, with its share of the votes unless those are still secret. */
function Option({ o, poll, disabled, onChoose }: OptionProps) {
    const hidden = poll.secret && !poll.ended;
    const share = poll.voters && !hidden ? o.count / poll.voters : 0;
    return (
        <button
            type="button"
            aria-pressed={o.mine}
            aria-label={`${o.text}${hidden ? "" : `, ${votes(o.count)}`}`}
            disabled={disabled}
            onClick={onChoose}
            className="relative flex w-full items-center gap-2 overflow-hidden rounded-lg border border-edge bg-page px-2.5 py-1.5 text-left text-sm enabled:hover:border-soft aria-pressed:border-accent"
        >
            <span aria-hidden className="absolute inset-y-0 left-0 bg-tint" style={{ width: `${share * 100}%` }} />
            <span
                className={`relative grid size-4 shrink-0 place-items-center border ${poll.most === 1 ? "rounded-full" : "rounded"} ${o.mine ? "border-accent bg-accent text-on-accent" : "border-edge"}`}
            >
                {o.mine && <Check size={11} strokeWidth={3} />}
            </span>
            <span className="relative min-w-0 flex-1 wrap-anywhere">{o.text}</span>
            {!hidden && <span className="relative text-xs text-soft tabular-nums">{o.count}</span>}
        </button>
    );
}

/** One answer of a poll, and what to do when it is chosen. */
interface OptionProps {
    o: PollOption;
    poll: Poll;
    disabled: boolean;
    onChoose: () => void;
}

/** What the person should know about this poll, in a line below it. */
function facts(poll: Poll, offered: boolean): string {
    return [
        votes(poll.voters).replace(/votes?$/, poll.voters === 1 ? "person voted" : "people voted"),
        poll.ended ? "This poll has ended" : poll.secret ? "The count shows when it ends" : "",
        !poll.ended && poll.most > 1 ? `Choose up to ${Math.min(poll.most, poll.options.length)}` : "",
        !poll.ended && !offered ? "You can't vote from here" : "",
    ]
        .filter(Boolean)
        .join(". ");
}

/** A poll in a message, where the person can vote if the network takes that. */
export function PollView({ m, poll, can }: { m: Message; poll: Poll; can: boolean }) {
    const source = useSource();
    const offered = !!useSnapshot().chats.find((c) => c.id === m.chatId)?.capabilities.polls;
    const [busy, setBusy] = useState(false);
    const full = poll.most > 1 && poll.options.filter((o) => o.mine).length >= poll.most;
    const cast = (id: string) => {
        // A second vote before the first is saved would start from an old count.
        if (busy) return;
        setBusy(true);
        source
            .vote(m.chatId, m.id, choose(poll, id))
            .catch((e: unknown) => say(withReason("Couldn't save your vote.", e)))
            .finally(() => setBusy(false));
    };
    return (
        <div role="group" aria-label={`Poll: ${poll.question}`} className="w-72 max-w-full space-y-1.5 py-1">
            <p className="font-medium wrap-anywhere">{poll.question}</p>
            {poll.options.map((o) => (
                <Option key={o.id} o={o} poll={poll} disabled={!can || (full && !o.mine)} onChoose={() => cast(o.id)} />
            ))}
            <p className="text-xs text-soft">{facts(poll, offered)}</p>
            {poll.refused && <p className="text-xs text-danger">The network didn't take your last vote. Vote again.</p>}
        </div>
    );
}

const field =
    "h-9 w-full min-w-0 shrink rounded-lg border border-edge bg-transparent px-3 text-sm placeholder:text-soft";

/** The chat that a poll goes to, and what to do once it is on its way. */
interface DialogProps {
    chat: Chat;
    place: string;
    onSent: () => void;
    onClose: () => void;
}

/** The dialog that asks for a poll's question and options, within what the network allows, and sends it. */
export function PollDialog({ chat, place, onSent, onClose }: DialogProps) {
    const source = useSource();
    const rules = chat.capabilities.polls ?? {};
    const [question, setQuestion] = useState("");
    const [options, setOptions] = useState([
        { id: 0, text: "" },
        { id: 1, text: "" },
    ]);
    const [several, setSeveral] = useState(false);
    const [problem, setProblem] = useState<string>();
    const added = useRef(false);
    const change = (id: number, text: string) => setOptions(options.map((o) => (o.id === id ? { id, text } : o)));
    const send = () => {
        const words = question.trim();
        const list = options.map((o) => o.text.trim()).filter(Boolean);
        const wrong = pollProblem(words, list, rules);
        setProblem(wrong);
        if (wrong) return;
        try {
            sendIn(source, chat.id, [{ text: words, poll: { options: list, most: several ? list.length : 1 } }]);
            onSent();
            onClose();
        } catch (e) {
            setProblem(wordsOf(e, "This couldn't be sent."));
        }
    };
    return (
        <Modal label="Make a poll" onClose={onClose} className="my-auto w-[min(26rem,calc(100vw-2rem))]">
            <form
                className="flex max-h-[calc(100dvh-2rem)] flex-col gap-2 overflow-y-auto p-5"
                onSubmit={(e) => {
                    e.preventDefault();
                    send();
                }}
            >
                <h2 className="text-title font-semibold">Make a poll</h2>
                <p className="text-sm text-soft">
                    For {chat.name} on {place}
                </p>
                <input
                    // The dialog opens to write.
                    autoFocus
                    aria-label="Question"
                    placeholder="Question"
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    className={`${field} mt-2 shrink-0!`}
                />
                {options.map((o, i) => (
                    <div key={o.id} className="flex items-center gap-1">
                        <input
                            ref={(el) => {
                                // One the person just added is the one they want to fill in.
                                if (!el || !added.current || i !== options.length - 1) return;
                                added.current = false;
                                el.focus();
                            }}
                            aria-label={`Option ${i + 1}`}
                            placeholder={`Option ${i + 1}`}
                            value={o.text}
                            maxLength={rules.maxLength}
                            onChange={(e) => change(o.id, e.target.value)}
                            className={field}
                        />
                        {options.length > 2 && (
                            <button
                                type="button"
                                className="icon-btn"
                                aria-label={`Remove option ${i + 1}`}
                                onClick={() => setOptions(options.filter((x) => x.id !== o.id))}
                            >
                                <X size={15} />
                            </button>
                        )}
                    </div>
                ))}
                {options.length < (rules.maxOptions ?? Infinity) && (
                    <button
                        type="button"
                        className="flex items-center gap-1.5 self-start rounded-md px-2 py-1 text-sm font-medium hover:bg-hover"
                        onClick={() => {
                            added.current = true;
                            setOptions([...options, { id: Math.max(...options.map((o) => o.id)) + 1, text: "" }]);
                        }}
                    >
                        <Plus size={15} /> Add an option
                    </button>
                )}
                <label className="flex items-center gap-2.5 text-sm">
                    <input
                        type="checkbox"
                        checked={several}
                        onChange={(e) => setSeveral(e.target.checked)}
                        className="size-4 accent-accent"
                    />
                    People can choose more than one
                </label>
                {problem && (
                    <p role="alert" className="text-sm text-danger">
                        {problem}
                    </p>
                )}
                <div className="mt-2 flex justify-end gap-2 text-sm font-medium">
                    <button type="button" className="rounded-lg px-3 py-1.5 hover:bg-hover" onClick={onClose}>
                        Cancel
                    </button>
                    <button type="submit" className="rounded-lg bg-accent px-3 py-1.5 text-on-accent">
                        Send poll
                    </button>
                </div>
            </form>
        </Modal>
    );
}
