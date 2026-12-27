import {
    AlarmClock,
    Check,
    CheckCheck,
    CircleCheck,
    Clock,
    Eye,
    KeyRound,
    MapPin,
    Phone,
    Timer,
    TriangleAlert,
    Video,
} from "lucide-react";
import type { ReactNode } from "react";
import { takesReaction, type Allowed } from "../domain/allowed.ts";
import { bodyText } from "../domain/preview.ts";
import { isContact, linksIn } from "../domain/shared.ts";
import { inShort } from "../domain/text.ts";
import type { TimelineRow } from "../domain/timeline.ts";
import type { Body, Delivery, Media, Message, Reaction } from "../domain/types.ts";
import { Face } from "./bits.tsx";
import { Contacts } from "./Contacts.tsx";
import { useSnapshot, useSource } from "./data.ts";
import { clock, exact, reminderText, mapOf } from "./format.ts";
import { LinkCards } from "./LinkCard.tsx";
import { Clip, FileCard, Picture, Sound, Sticker } from "./MediaView.tsx";
import { needsStatus, react } from "./messageTools.ts";
import { PersonMenu } from "./PersonMenu.tsx";
import { PollView } from "./Poll.tsx";
import { Words } from "./RichText.tsx";
import { useUi } from "./state.ts";

/** How each state of a message on its way out looks. A bad one needs the person's attention. */
const DELIVERY: Record<Delivery, { icon: typeof Check; label: string; bad?: boolean }> = {
    waiting: { icon: Clock, label: "Waiting to send" },
    sending: { icon: Clock, label: "Sending" },
    accepted: { icon: CircleCheck, label: "Sent to Beeper, not confirmed by the network" },
    sent: { icon: Check, label: "Sent" },
    delivered: { icon: CheckCheck, label: "Delivered" },
    failed: { icon: TriangleAlert, label: "Not sent", bad: true },
    unknown: {
        icon: TriangleAlert,
        label: "Can't tell if this was sent. Check in Beeper before trying again",
        bad: true,
    },
};

/** Shows a file in the way that fits its kind. */
function MediaBody({ m, media }: { m: Message; media: Media }) {
    switch (media.kind) {
        case "sticker":
            return <Sticker m={m} media={media} />;
        case "image":
            return <Picture m={m} media={media} />;
        case "video":
            return <Clip m={m} media={media} />;
        case "audio":
        case "voice":
            return <Sound m={m} media={media} />;
        case "file":
            return isContact(media) ? <Contacts m={m} media={media} /> : <FileCard m={m} media={media} />;
    }
}

/** A place in a message. Its map opens in a tab of its own, and only when the person asks for it. */
function LocationView({ body }: { body: Extract<Body, { kind: "location" }> }) {
    // Many bridges put a link to a map in the words.
    const at = linksIn(body).length ? undefined : body.at;
    return (
        <span className="flex items-start gap-2">
            <MapPin size={16} className="mt-0.5 shrink-0 text-soft" />
            <span className="min-w-0">
                <Words text={body.text || "Location"} rich={body.rich} />
                {at && (
                    <a
                        href={mapOf(at)}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="block text-sm text-accent underline underline-offset-2"
                    >
                        Open the map
                    </a>
                )}
            </span>
        </span>
    );
}

/** Shows what a message holds. */
function BodyView({ m, can }: { m: Message; can: Allowed }) {
    const { body } = m;
    switch (body.kind) {
        case "text":
            return <Words text={body.text} rich={body.rich} />;
        case "image":
        case "sticker":
        case "video":
        case "audio":
        case "voice":
        case "file":
            return (
                <>
                    <MediaBody m={m} media={body} />
                    {body.caption && (
                        <div className="mt-1.5 px-2 pb-0.5">
                            <Words text={body.caption} rich={body.rich} />
                        </div>
                    )}
                </>
            );
        case "locked":
            return (
                <span className="flex items-start gap-2">
                    <KeyRound size={16} className="mt-0.5 shrink-0 text-danger" />
                    <span>
                        <span className="block font-medium">Can't be read yet</span>
                        <span className="text-sm text-soft">{body.reason}</span>
                    </span>
                </span>
            );
        case "call":
            return (
                <span className="flex items-center gap-2">
                    {body.video ? <Video size={15} /> : <Phone size={15} />} {bodyText(body)}
                </span>
            );
        case "deleted":
            return <span className="text-soft italic">{bodyText(body)}</span>;
        case "poll":
            return <PollView m={m} poll={body} can={can.vote} />;
        case "location":
            return <LocationView body={body} />;
        case "unsupported":
            return (
                <>
                    {body.text && <Words text={body.text} rich={undefined} />}
                    <span className="block text-soft">
                        Beepette can't show this yet: {body.what}. Open it in Beeper.
                    </span>
                </>
            );
        case "notice":
            return <span className="text-soft">{body.text}</span>;
    }
}

/** The message that this one answers. Pressing it goes there. */
const Quote = ({ of, chatId }: { of: NonNullable<Message["replyTo"]>; chatId: string }) => (
    <button
        type="button"
        title="Go to the message"
        onClick={() => useUi.getState().set({ target: { chatId, id: of.id } })}
        className="mb-1.5 block w-full min-w-0 rounded-r-md border-l-2 border-accent bg-page/60 px-2 py-1 text-left text-sm text-soft hover:bg-page hover:text-ink"
    >
        <span className="sr-only">Go to the message from </span>
        <span className="block truncate text-xs font-semibold text-accent">{of.senderName}</span>
        <span className="line-clamp-2 wrap-anywhere">{of.text}</span>
    </button>
);

/** The reactions under a message. Pressing one adds or removes the person's own. */
function Reactions({ m, list, can }: { m: Message; list: Reaction[]; can: boolean }) {
    const network = useSnapshot().chats.find((c) => c.id === m.chatId)?.capabilities;
    const source = useSource();
    return (
        <ul aria-label="Reactions" className="relative z-1 -mt-1.5 flex flex-wrap gap-1 px-2">
            {list.map((r) => (
                <li key={r.key}>
                    <button
                        type="button"
                        aria-pressed={r.mine}
                        title={r.by?.length ? inShort(r.by) : undefined}
                        aria-label={`${r.label}, ${r.count}. ${r.mine ? "Take back yours" : "Add yours"}`}
                        // A custom emoji belongs to its network, so it can only be taken back here.
                        disabled={!can || (!r.mine && (r.key.startsWith("mxc:") || !takesReaction(network, r.key)))}
                        onClick={() => react(source, m, r.key, !r.mine)}
                        className={`rounded-full border bg-page px-1.5 text-xs leading-[22px] enabled:hover:bg-hover ${r.mine ? "border-accent" : "border-line"}`}
                    >
                        {r.label}
                        {r.count > 1 && ` ${r.count}`}
                    </button>
                </li>
            ))}
        </ul>
    );
}

/** Says what went wrong with a message, an edit or a deletion. */
function badWords(m: Message, label: string): string {
    if (m.body.kind === "deleted") return "Not deleted";
    if (!m.edited) return label;
    return m.delivery === "failed" ? "Edit not sent" : "Can't tell if this edit was sent. Check in Beeper";
}

/** How far a message got. That it was read says more than that it arrived. */
function deliveryIn(m: Message, group: boolean): (typeof DELIVERY)[Delivery] | undefined {
    const d = m.delivery && DELIVERY[m.delivery];
    if (d?.bad || !m.seen?.length) return d;
    return { icon: Eye, label: group ? `Seen by ${inShort(m.seen)}` : "Seen" };
}

/** The time of a message, how far it got, and its reminder. */
function Status({ m, group, remindAt }: { m: Message; group: boolean; remindAt: number | undefined }) {
    const d = deliveryIn(m, group);
    return (
        <span
            className={`mt-0.5 flex max-w-full flex-wrap items-center gap-1 px-3 text-xs ${d?.bad ? "font-medium text-danger" : "text-soft"}`}
        >
            <time dateTime={new Date(m.at).toISOString()} title={exact(m.at)} className="shrink-0 tabular-nums">
                {clock(m.at)}
            </time>
            {remindAt !== undefined && (
                <span className="flex items-center gap-1" title={exact(remindAt)}>
                    <AlarmClock size={13} aria-hidden /> <span>{reminderText(remindAt)}</span>
                </span>
            )}
            {m.edited && <span>Edited</span>}
            {m.outdated && <span>Edited, but the new version can't be read yet</span>}
            {m.disappears && (
                <span title={m.disappears.at ? `Disappears ${exact(m.disappears.at)}` : "Disappearing message"}>
                    <Timer size={13} role="img" aria-label="Disappearing message" />
                </span>
            )}
            {d?.bad ? (
                <>
                    <d.icon size={13} className="shrink-0" /> {badWords(m, d.label)}
                    {m.problem && `. ${m.problem}`}
                </>
            ) : (
                d && (
                    <span title={d.label} className="flex items-center gap-1">
                        <d.icon size={13} role="img" aria-label={d.label} />
                        {/* Sending has the same clock, but goes on by itself. */}
                        {m.delivery === "waiting" && <span aria-hidden>Waiting</span>}
                    </span>
                )
            )}
        </span>
    );
}

/** What the person can do about a message this browser still holds. */
function Unsent({ m, id }: { m: Message; id: string }) {
    const source = useSource();
    const { changes } = useSnapshot();
    const button = "rounded-md px-2 py-1 font-medium hover:bg-hover disabled:opacity-60";
    return (
        <span className="flex gap-1 px-1 text-xs">
            <button
                type="button"
                className={button}
                disabled={changes !== "on"}
                onClick={() => source.retry(m.chatId, id)}
            >
                Try again
            </button>
            <button type="button" className={button} onClick={() => source.discard(m.chatId, id)}>
                {m.edited ? "Drop the edit" : "Delete"}
            </button>
        </span>
    );
}

/** The sender's picture beside the last message of a run, which opens their menu. */
const SenderFace = ({ row }: { row: TimelineRow }) => (
    <span className="col-start-1 row-start-2 mr-2 w-7 self-end">
        {row.endsRun && (
            <PersonMenu
                chatId={row.message.chatId}
                personId={row.message.senderId}
                className="block rounded-full"
                pointerOnly
            >
                <Face name={row.message.senderName} picture={row.message.senderPicture} size={28} />
            </PersonMenu>
        )}
    </span>
);

/** A message, and what the row around it needs to know. */
interface RowProps {
    row: TimelineRow;
    showSender: boolean;
    can: Allowed;
    /** When Beeper reminds the person of it. */
    remindAt: number | undefined;
    /** The buttons for this message, while the pointer or the keyboard is on it. */
    toolbar: ReactNode;
}

/** A row in a chat: a message, or a note about the chat in the middle. */
export function MessageRow(props: RowProps) {
    const { body } = props.row.message;
    return body.kind === "notice" ? (
        <p className="my-2 text-center text-xs whitespace-pre-wrap text-soft">{body.text}</p>
    ) : (
        <Bubble {...props} />
    );
}

/** How the bubble around a message looks. A sticker by itself has none. */
function bubbleOf({ body, mine, replyTo }: Message): string {
    if (body.kind === "sticker" && !replyTo && !body.caption) return "p-1!";
    const outlined = ["deleted", "locked", "unsupported", "call"].includes(body.kind);
    const fill = outlined ? "border border-line" : mine ? "bg-tint" : "bg-bubble";
    return body.kind === "image" || body.kind === "video" ? `${fill} p-1!` : fill;
}

/**
 * A message in its bubble, with what goes around it. Only the bubble sets the row for the picture and the tools, so
 * names and receipts can wrap independently.
 */
function Bubble({ row, showSender, can, remindAt, toolbar }: RowProps) {
    const m = row.message;
    const bad = DELIVERY[m.delivery ?? "sent"].bad ?? false;
    return (
        <div
            className={`swipe-moves grid grid-cols-[auto_minmax(0,auto)_auto] ${m.mine ? "justify-end justify-items-end" : "justify-start justify-items-start"} ${row.startsRun ? "mt-3" : "mt-0.5"}`}
        >
            {!m.mine && showSender && <SenderFace row={row} />}
            {showSender && row.startsRun && !m.mine && (
                <PersonMenu
                    chatId={m.chatId}
                    personId={m.senderId}
                    className="message-content row-start-1 truncate px-3 text-sm leading-6 font-semibold text-accent"
                >
                    {m.senderName}
                </PersonMenu>
            )}
            <div
                data-bubble
                className={`message-content row-start-2 rounded-2xl px-3 py-1.5 wrap-anywhere ${bubbleOf(m)}`}
            >
                {m.replyTo && <Quote of={m.replyTo} chatId={m.chatId} />}
                <BodyView m={m} can={can} />
                <LinkCards m={m} />
            </div>
            <div className={`message-content row-start-3 flex flex-col ${m.mine ? "items-end" : "items-start"}`}>
                {!!m.reactions?.length && <Reactions m={m} list={m.reactions} can={can.react} />}
                {(row.endsRun || needsStatus(m, bad) || !!remindAt) && (
                    <Status m={m} group={showSender} remindAt={remindAt} />
                )}
                {m.queuedId !== undefined && bad && <Unsent m={m} id={m.queuedId} />}
            </div>
            {toolbar}
        </div>
    );
}
