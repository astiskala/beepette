import { Keyboard, Monitor, Moon, Settings, Sun } from "lucide-react";
import type { ReactNode } from "react";
import { unreadTotals } from "../domain/inbox.ts";
import { LabelBadge, NetworkBadge } from "./bits.tsx";
import { useInbox, useOutbox } from "./data.ts";
import { useUi, type Theme } from "./state.ts";
import { usePhone } from "./touch.ts";
import { viewsFor } from "./views.ts";

/** How the theme button looks for each theme, and which theme it goes to next. */
const THEMES: Record<Theme, { next: Theme; icon: typeof Sun; label: string }> = {
    system: { next: "light", icon: Monitor, label: "Theme: same as your computer" },
    light: { next: "dark", icon: Sun, label: "Theme: light" },
    dark: { next: "system", icon: Moon, label: "Theme: dark" },
};

/** A button in the rail. Its shortcut shows when someone points at it. */
function RailButton({
    label,
    shortcut,
    active,
    count,
    counts = "unread",
    onClick,
    children,
}: {
    label: string;
    /** The key that does the same. */
    shortcut?: string | undefined;
    active: boolean;
    count: number;
    /** What the number counts. Only unread chats stand out. */
    counts?: "unread" | "waiting" | "not arrived";
    onClick: () => void;
    children: ReactNode;
}) {
    return (
        <button
            type="button"
            title={shortcut ? `${label} (${shortcut})` : label}
            aria-pressed={active}
            aria-label={count ? `${label}, ${count} ${counts}` : label}
            onClick={onClick}
            className="relative grid size-10 shrink-0 place-items-center rounded-xl hover:bg-hover aria-pressed:bg-page aria-pressed:shadow-sm"
        >
            {active && (
                <span className="absolute -left-2 h-5 w-1 rounded-r bg-accent phone:-bottom-2 phone:left-auto phone:h-1 phone:w-5 phone:rounded-t phone:rounded-b-none" />
            )}
            {children}
            {count > 0 && (
                <span
                    className={`absolute -top-0.5 -right-0.5 min-w-4 rounded-full px-1 text-center text-[10px] leading-4 font-bold ring-2 ring-bg ${counts === "unread" ? "bg-accent text-on-accent" : "bg-line text-ink"}`}
                >
                    {count > 99 ? "99+" : count}
                </span>
            )}
        </button>
    );
}

/** The narrow bar with the views, networks, labels and settings: at the side, or at the bottom of a phone. */
export function Rail() {
    const { all, networks, labels } = useInbox();
    const { view, network, label, theme, letterKeys, set } = useUi();
    const everywhere = !network && !label;
    const totals = unreadTotals(all);
    const T = THEMES[theme];
    // On a phone the menu above the list has the rest, which leaves room for the networks.
    const phone = usePhone();
    const views = viewsFor(all, {}, view, useOutbox().length).filter(
        (v) =>
            !phone ||
            ["inbox", "unread"].includes(v.id) ||
            v.id === view ||
            (["requests", "outbox"].includes(v.id) && v.count > 0),
    );
    return (
        <nav
            aria-label="Lists, networks and labels"
            className="flex w-14 shrink-0 flex-col items-center gap-1 bg-bg pt-1 pb-2 phone:h-14 phone:w-auto phone:flex-row phone:border-t phone:border-line phone:py-0 phone:pr-2"
        >
            <h1 className="sr-only">Beepette</h1>
            <div className="flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto px-2 pt-1 [scrollbar-width:none] phone:h-full phone:min-w-0 phone:flex-row phone:overflow-x-auto phone:overflow-y-hidden phone:py-0">
                <div role="group" aria-label="Show" className="flex flex-col gap-1 phone:flex-row">
                    {views.map((v) => (
                        <RailButton
                            key={v.id}
                            label={v.label}
                            shortcut={letterKeys ? v.key : undefined}
                            active={everywhere && view === v.id}
                            // The unread list would only repeat the inbox's number.
                            count={v.id === "inbox" ? totals.all : v.id === "unread" ? 0 : v.count}
                            counts={v.id === "inbox" ? "unread" : v.id === "outbox" ? "not arrived" : "waiting"}
                            onClick={() => set({ view: v.id, network: undefined, label: undefined, filter: {} })}
                        >
                            <v.icon size={20} />
                        </RailButton>
                    ))}
                </div>
                <span className="my-1 h-px w-6 shrink-0 bg-line phone:mx-1 phone:my-0 phone:h-6 phone:w-px" />
                {networks.map((n) => (
                    <RailButton
                        key={n.id}
                        label={n.name}
                        active={network === n.id}
                        count={totals.byNetwork.get(n.id) ?? 0}
                        onClick={() =>
                            set({ view: "inbox", network: network === n.id ? undefined : n.id, label: undefined })
                        }
                    >
                        <NetworkBadge network={n} size={24} />
                    </RailButton>
                ))}
                {labels.length > 0 && (
                    <span className="my-1 h-px w-6 shrink-0 bg-line phone:mx-1 phone:my-0 phone:h-6 phone:w-px" />
                )}
                {labels.map((l) => (
                    <RailButton
                        key={l.id}
                        label={`Label ${l.name}`}
                        active={label === l.id}
                        count={totals.byLabel.get(l.id) ?? 0}
                        onClick={() =>
                            set({ view: "inbox", label: label === l.id ? undefined : l.id, network: undefined })
                        }
                    >
                        <LabelBadge label={l} size={24} />
                    </RailButton>
                ))}
            </div>
            <button
                type="button"
                className="icon-btn"
                title={T.label}
                aria-label={T.label}
                onClick={() => set({ theme: T.next })}
            >
                <T.icon size={17} />
            </button>
            <button
                type="button"
                className="icon-btn"
                title="Settings"
                aria-label="Settings"
                onClick={() => set({ dialog: "settings" })}
            >
                <Settings size={17} />
            </button>
            <button
                type="button"
                className="icon-btn phone:hidden"
                title="Shortcuts and about"
                aria-label="Shortcuts and about"
                onClick={() => set({ dialog: "help" })}
            >
                <Keyboard size={17} />
            </button>
        </nav>
    );
}
