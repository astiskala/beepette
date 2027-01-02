import { Ellipsis, Unlink, X } from "lucide-react";
import { Menu } from "@base-ui/react/menu";
import { useState } from "react";
import { limitsOf } from "../domain/allowed.ts";
import type { Conversation } from "../domain/inbox.ts";
import { networkIdOf } from "../domain/inbox.ts";
import { blockedReason } from "../domain/route.ts";
import type { Chat } from "../domain/types.ts";
import { ConversationFace, Face, LabelBadge, NetworkBadge } from "./bits.tsx";
import { ActionItems } from "./ActionItems.tsx";
import { openActions } from "./chatActions.ts";
import { dueTime, reminderText } from "./format.ts";
import { membersOf, placeName, placesOf, useInbox, useList, useSnapshot, useSource } from "./data.ts";
import { GroupSettings } from "./GroupSettings.tsx";
import { useLayout } from "./layout.ts";
import { attempt, mergeActions, takeOut } from "./merging.ts";
import { Modal } from "./Modal.tsx";
import { MenuPanel } from "./Panel.tsx";
import { PersonMenu } from "./PersonMenu.tsx";
import { Shared } from "./Shared.tsx";
import { DefaultRoute } from "./DefaultRoute.tsx";
import { useUi } from "./state.ts";
import { TimerSetting } from "./TimerSetting.tsx";

/** The labels the chat has. */
function Labels({ c }: { c: Conversation }) {
    const labels = useInbox().labels.filter((l) => c.labels.includes(l.id));
    if (!labels.length) return null;
    return (
        <section className="space-y-2 border-b border-line px-4 py-3 text-sm">
            <h3 className="font-medium">Labels</h3>
            {labels.map((l) => (
                <p key={l.id} className="flex items-center gap-2">
                    <LabelBadge label={l} size={18} /> <span className="truncate">{l.name}</span>
                </p>
            ))}
        </section>
    );
}

/** What the person set in Beeper. It can only be changed there. */
function FromBeeper({ c }: { c: Conversation }) {
    const { remindersMissing } = useSnapshot();
    if (!c.snoozedUntil && !c.remindAt && !remindersMissing) return null;
    return (
        <section className="space-y-2 border-b border-line px-4 py-3 text-sm">
            <h3 className="font-medium">Set in Beeper</h3>
            {c.snoozedUntil && <p>Snoozed until {dueTime(c.snoozedUntil)}</p>}
            {c.remindAt && <p>{reminderText(c.remindAt)}</p>}
            {remindersMissing && <p className="text-soft">Some older reminders couldn't be read yet.</p>}
        </section>
    );
}

/** Closes the details. */
const close = () => useUi.getState().set({ details: false });

/**
 * Closes the details that lie on top of the chat, and focuses their button. Safari doesn't focus a button that is
 * clicked, so the browser may have nowhere to go back to.
 */
function closeSheet(): void {
    close();
    requestAnimationFrame(() => {
        if (document.activeElement === document.body) document.getElementById("details")?.focus();
    });
}

/** The details of a chat: beside it, or on top of it. On top, nothing underneath can be typed in or changed. */
export function Details({ c }: { c: Conversation }) {
    const { beside } = useLayout();
    if (beside) {
        return (
            <aside
                aria-label="Details"
                className="flex w-72 shrink-0 flex-col overflow-y-auto border-l border-line bg-panel"
            >
                <Content c={c} onClose={close} />
            </aside>
        );
    }
    return (
        <Modal
            label="Details"
            onClose={closeSheet}
            className="mr-0! h-dvh max-h-none! w-full max-w-none! rounded-none! border-y-0! border-r-0! sm:w-72 phone:border-0! phone:py-[env(safe-area-inset-top)] phone:sm:w-full"
        >
            <div className="flex h-full flex-col overflow-y-auto bg-panel">
                {/* What an action says or asks next would be out of reach under the sheet. */}
                <Content c={c} onClose={closeSheet} onAction={closeSheet} />
            </div>
        </Modal>
    );
}

/** The changes worth having at hand here. The menu beside them has the rest. */
const AT_HAND = ["pin", "mute", "archive"];

/** The chat's picture and name, with the most useful actions. */
function Heading({ c, onAction }: { c: Conversation; onAction: (() => void) | undefined }) {
    const source = useSource();
    const { dir } = useInbox();
    const { order } = useList();
    const on = useSnapshot().changes === "on";
    const actions = openActions(source, c, order, on);
    return (
        <section className="flex flex-col items-center border-b border-line px-4 pt-5 pb-3 text-center">
            <ConversationFace c={c} size={64} />
            <h3 className="mt-3 max-w-full text-base font-semibold wrap-anywhere">{c.name}</h3>
            <p className="text-sm text-soft">{placesOf(c, dir).full}</p>
            <div className={`mt-3 grid w-full gap-1 ${on ? "grid-cols-4" : ""}`}>
                {AT_HAND.flatMap((id) => actions.find((a) => a.id === id) ?? []).map((a) => (
                    <button
                        key={a.id}
                        type="button"
                        aria-label={a.label}
                        className="flex flex-col items-center gap-1 rounded-lg px-1 py-2 text-xs hover:bg-hover"
                        onClick={() => {
                            if (a.id === "archive") onAction?.();
                            a.run();
                        }}
                    >
                        <a.icon size={18} className="text-soft" /> {a.short ?? a.label}
                    </button>
                ))}
                <Menu.Root>
                    <Menu.Trigger className="flex flex-col items-center gap-1 rounded-lg px-1 py-2 text-xs hover:bg-hover">
                        <Ellipsis size={18} className="text-soft" /> More
                    </Menu.Trigger>
                    <MenuPanel align="end" sideOffset={4}>
                        <ActionItems of={actions} before={onAction} />
                    </MenuPanel>
                </Menu.Root>
            </div>
        </section>
    );
}

/** How many members show before the person asks for the others. */
const FEW = 8;

/** The members of a chat. Long lists start out short. */
function People({ chat }: { chat: Chat }) {
    const [all, setAll] = useState(false);
    const people = chat.participants.filter((p) => p.role === "person" || (p.role === "self" && chat.group));
    // A group can have thousands of members.
    const shown = people.slice(0, all ? 500 : FEW);
    return (
        <>
            {chat.group && <p className="mt-2 text-sm text-soft">{people.length} people</p>}
            <ul className="mt-2 space-y-1.5">
                {shown.map((p) => (
                    <li key={p.id}>
                        <PersonMenu
                            chatId={chat.id}
                            personId={p.id}
                            className="flex max-w-full items-center gap-2 text-left text-sm"
                        >
                            <Face name={p.name} picture={p.picture} size={24} />
                            <span className="truncate">{p.name}</span>
                        </PersonMenu>
                    </li>
                ))}
            </ul>
            {!all && people.length > FEW && (
                <button
                    type="button"
                    className="mt-1 rounded-md px-2 py-1 text-sm font-medium hover:bg-hover"
                    onClick={() => setAll(true)}
                >
                    Show {people.length > 500 ? "more" : "everyone"}
                </button>
            )}
            {all && people.length > 500 && <p className="mt-2 text-xs text-soft">and {people.length - 500} more</p>}
        </>
    );
}

/** What the details show, both beside the chat and on top of it. */
function Content({ c, onClose, onAction }: { c: Conversation; onClose: () => void; onAction?: () => void }) {
    const { dir } = useInbox();
    const source = useSource();
    const on = useSnapshot().changes === "on";
    const actions = on ? mergeActions(source, c) : [];
    // Taking one out of two would be a split.
    const canTakeOut = on && c.merged && !c.fixed && c.chats.length + c.missing > 2;
    return (
        <>
            <header className="flex h-14 shrink-0 items-center border-b border-line px-4">
                <h2 className="flex-1 text-title font-semibold">Details</h2>
                <button type="button" data-first className="icon-btn" aria-label="Close details" onClick={onClose}>
                    <X size={18} />
                </button>
            </header>
            <Heading c={c} onAction={onAction} />
            {c.missing > 0 && (
                <p className="border-b border-line px-4 py-3 text-sm text-danger">
                    {c.missing === 1 ? "One chat" : `${c.missing} chats`} in this merged chat can't be shown here.
                </p>
            )}
            <Labels c={c} />
            <FromBeeper c={c} />
            {on && c.merged && <DefaultRoute c={c} />}
            {membersOf(c, dir).map((chat) => {
                const bots = chat.participants.filter((p) => p.role !== "person" && p.role !== "self").length;
                const blocked = blockedReason(chat);
                return (
                    <section key={chat.id} className="border-b border-line px-4 py-3">
                        <h3 className="flex items-center gap-2 font-medium">
                            <NetworkBadge network={dir.networks.get(networkIdOf(chat, dir.accounts) ?? "")} size={18} />{" "}
                            {placeName(chat, dir)}
                        </h3>
                        {blocked && <p className="mt-2 text-sm text-danger">{blocked}</p>}
                        {chat.about && (
                            <p className="mt-2 line-clamp-6 text-sm wrap-anywhere whitespace-pre-line">{chat.about}</p>
                        )}
                        <People chat={chat} />
                        <TimerSetting chat={chat} />
                        <GroupSettings chat={chat} alone={!c.merged} {...(onAction ? { onAction } : {})} />
                        <p className="mt-2 text-xs text-soft empty:hidden">{limitsOf(chat.capabilities)}</p>
                        {canTakeOut && (
                            <button
                                type="button"
                                className="side-btn mt-2"
                                aria-label={`Take out ${chat.name} on ${placeName(chat, dir)}`}
                                onClick={() => {
                                    onAction?.();
                                    attempt(c, takeOut(source, c, chat));
                                }}
                            >
                                <Unlink size={15} /> Take out
                            </button>
                        )}
                        {bots > 0 && (
                            <p className="mt-2 text-xs text-soft">
                                {bots} {bots === 1 ? "bot that connects" : "bots that connect"} this network{" "}
                                {bots === 1 ? "is" : "are"} hidden.
                            </p>
                        )}
                    </section>
                );
            })}
            {actions.length > 0 && (
                <div className="flex flex-col items-start gap-2 border-b border-line px-4 py-3">
                    {actions.map((a) => (
                        <button
                            key={a.id}
                            type="button"
                            className="side-btn"
                            onClick={() => {
                                onAction?.();
                                a.run();
                            }}
                        >
                            <a.icon size={15} /> {a.label}
                        </button>
                    ))}
                </div>
            )}
            {/* Last, as it grows and shrinks while messages load, and would move what is being clicked. */}
            <Shared c={c} onAction={onAction} />
            {c.fixed && (
                <p className="px-4 py-3 text-sm text-soft">
                    This merged chat has a form Beepette doesn't know, so it can only be changed in Beeper.
                </p>
            )}
        </>
    );
}
