import { fault } from "../source/health.ts";
import { useEffect, useRef } from "react";
import { activity, newlyActive, worthAlert } from "../domain/alerts.ts";
import type { Conversation } from "../domain/inbox.ts";
import { open } from "./actions.ts";
import { useSnapshot, useSource, type Inbox } from "./data.ts";
import { useUi } from "./state.ts";

/**
 * How long to wait before a notification, in milliseconds. Long enough for a message to be decrypted, or to be read on
 * another device.
 */
const PAUSE = 1200;
/** The most notifications at once. More chats than this share one. */
const MOST = 3;

/** Shows a notification, which opens the chat when it is pressed. */
function show(title: string, body: string, tag: string, onClick: () => void): void {
    try {
        const n = new Notification(title, { body, tag, icon: "/icon.svg" });
        n.onclick = () => {
            window.focus();
            n.close();
            onClick();
        };
    } catch {
        // Some mobile browsers only allow notifications from a service worker.
    }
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
    const seen = useRef<{ since: number; at: Map<string, number> } | undefined>(undefined);

    useEffect(() => {
        const timers = waiting.current;
        return () => timers.forEach(clearTimeout);
    }, []);
    useEffect(() => {
        latest.current = inbox;
        if (!live) return;
        const { requestAlerts } = useUi.getState();
        const fresh = seen.current ? newlyActive(seen.current.at, inbox.all, seen.current.since, requestAlerts) : [];
        // Messages from before the page was ready are not news.
        seen.current = { since: seen.current?.since ?? Date.now(), at: activity(inbox.all) };
        if (!fresh.length || !allowed()) return;
        const timer = setTimeout(() => {
            waiting.current.delete(timer);
            // Asked again, because all of this can change while it waits.
            if (document.hasFocus() || !allowed() || source.snapshot().changes === "ended") return;
            const { alerts, requestAlerts: requests } = useUi.getState();
            const still = fresh
                .map((c) => latest.current.byId.get(c.id))
                .filter((c): c is Conversation => !!c && worthAlert(c, requests));
            if (still.length > MOST)
                show("Beepette", `New messages in ${still.length} chats`, "beepette", () => undefined);
            else
                for (const c of still)
                    show(c.name, alerts === "text" ? c.preview : "New message", c.id, () => open(source, c));
        }, PAUSE);
        waiting.current.add(timer);
    }, [inbox, live, source]);
}
