import { fault } from "../source/health.ts";
import { useEffect, useRef } from "react";
import { newIn, seenIn, worthAlert, type AlertRules, type Seen } from "../domain/alerts.ts";
import { networkIdOf, type Conversation, type Directory } from "../domain/inbox.ts";
import type { Chat } from "../domain/types.ts";
import { open } from "./actions.ts";
import { chime } from "./chime.ts";
import { useSnapshot, useSource, type Inbox } from "./data.ts";
import { useUi } from "./state.ts";

/**
 * How long to wait before a notification, in milliseconds. Long enough for a message to be decrypted, or to be read on
 * another device.
 */
const PAUSE = 1200;
/** The most notifications at once. More chats than this share one. */
const MOST = 3;

/** Something new in one chat of a conversation. */
interface News {
    c: Conversation;
    chat: Chat;
}

/** The notifications that may still show. They are closed with the inbox, as they can hold names and messages. */
const showing = new Set<Notification>();

/** Closes every notification of this page. */
function closeAll(): void {
    showing.forEach((n) => n.close());
    showing.clear();
}

/** Shows a notification, which opens the chat when it is pressed. */
function show(title: string, body: string, tag: string, silent: boolean, onClick: () => void): void {
    try {
        const n = new Notification(title, { body, tag, icon: "/icon.svg", ...(silent ? { silent } : {}) });
        showing.add(n);
        n.onclose = () => showing.delete(n);
        n.onclick = () => {
            window.focus();
            n.close();
            onClick();
        };
    } catch {
        // Some mobile browsers only allow notifications from a service worker.
    }
}

/** What the person set for this device. */
function rulesFor(dir: Directory): AlertRules {
    const { alertsFor, requestAlerts, silentNetworks } = useUi.getState();
    const networkOf = (chat: Chat) => networkIdOf(chat, dir.accounts);
    return { wanted: alertsFor, requests: requestAlerts, silent: silentNetworks, networkOf };
}

/** Whether both the person and the browser allow notifications. */
const allowed = (): boolean =>
    useUi.getState().alerts !== "off" && "Notification" in window && Notification.permission === "granted";

/**
 * Notifies about new messages while the page is open but not in front. It also reports when saving fails, or when
 * Beeper can't be reached for a while.
 */
export function useAlerts(inbox: Inbox): void {
    const source = useSource();
    const { status, changes } = useSnapshot();
    const live = status.kind === "live";
    useEffect(() => {
        if (status.trouble) fault("storage");
        if (status.kind !== "offline" || changes === "ended") return;
        const timer = setInterval(() => fault("sync"), 120000);
        return () => clearInterval(timer);
    }, [status.kind, status.trouble, changes]);
    const latest = useRef(inbox);
    const waiting = useRef(new Set<ReturnType<typeof setTimeout>>());
    const seen = useRef<{ since: number; at: Seen } | undefined>(undefined);

    useEffect(() => {
        const timers = waiting.current;
        const stop = () => {
            timers.forEach(clearTimeout);
            timers.clear();
            closeAll();
        };
        // Locking and signing out load the page again, which takes nothing down first.
        window.addEventListener("pagehide", stop);
        return () => {
            window.removeEventListener("pagehide", stop);
            stop();
        };
    }, []);
    useEffect(() => {
        latest.current = inbox;
        if (!live) return;
        const before = seen.current;
        const rules = rulesFor(inbox.dir);
        const fresh = before ? inbox.all.flatMap((c) => newIn(c, before.at, before.since, rules)?.id ?? []) : [];
        // Messages from before the page was ready are not news.
        seen.current = { since: before?.since ?? Date.now(), at: seenIn(inbox.all) };
        if (!fresh.length || !allowed()) return;
        const news = (): News[] => {
            // Asked again, because all of this can change while it waits.
            if (document.hasFocus() || !allowed() || source.snapshot().changes === "ended") return [];
            const { all, dir } = latest.current;
            const now = rulesFor(dir);
            return all.flatMap((c) => {
                const chat = c.chats.find((x) => fresh.includes(x.id) && worthAlert(c, x, now));
                return chat ? [{ c, chat }] : [];
            });
        };
        const tell = (silent: boolean) => {
            const still = news();
            if (still.length > MOST) {
                show("Beepette", `New messages in ${still.length} chats`, "beepette", silent, () => undefined);
            } else {
                for (const { c, chat } of still) {
                    show(c.name, useUi.getState().alerts === "text" ? chat.preview : "New message", c.id, silent, () =>
                        open(source, c),
                    );
                }
            }
        };
        // eslint-disable-next-line leaks/no-leaked-timeout -- a later change must not take back this alert, so all of them end with the inbox
        const timer = setTimeout(() => {
            const { alertSound } = useUi.getState();
            // The inbox may close while the chime waits for the browser. Its timers are then gone.
            const done = (silent: boolean) => waiting.current.delete(timer) && tell(silent);
            if (alertSound === "chime" && news().length) void chime().then(done);
            else done(alertSound === "none");
        }, PAUSE);
        waiting.current.add(timer);
    }, [inbox, live, source]);
}
