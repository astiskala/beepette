import { About } from "./About.tsx";
import { useId, useState, type ReactNode } from "react";
import { QUICK, TONES, toned } from "../domain/emoji.ts";
import { MOD } from "./keys.ts";
import { LIST } from "./layout.ts";
import { LockSetting } from "./LockSetting.tsx";
import { Modal } from "./Modal.tsx";
import { Report } from "./Report.tsx";
import { SearchSetting } from "./SearchSetting.tsx";
import { SignOut } from "./SignOut.tsx";
import { useUi, type Alerts, type UiState } from "./state.ts";
import { usePhone, useTouch } from "./touch.ts";

/** The choices for notifications, in the order they are offered. */
const ALERTS: [Alerts, string][] = [
    ["off", "Off"],
    ["name", "Who wrote"],
    ["text", "Who wrote and what"],
];

/** Settings that belong together, one to a line. */
const Group = ({ title, children }: { title: string; children: ReactNode }) => (
    <section className="mt-5">
        <h3 className="mb-1.5 px-1 text-xs font-semibold text-soft">{title}</h3>
        <div className="divide-y divide-line rounded-xl border border-line">{children}</div>
    </section>
);

/** One setting: its name and what it means on the left, and the control on the right. */
function Line({ label, note, children }: { label: string; note?: string; children: (noteId?: string) => ReactNode }) {
    const id = useId();
    return (
        <div className="px-3 py-2.5 text-sm">
            <label className="flex min-h-6 items-center justify-between gap-4 font-medium">
                <span className="min-w-0">{label}</span>
                {children(note && id)}
            </label>
            {note && (
                <p id={id} className="mt-0.5 pr-14 text-soft">
                    {note}
                </p>
            )}
        </div>
    );
}

/** The settings that are only on or off. */
type Switch = { [K in keyof UiState]: UiState[K] extends boolean ? K : never }[keyof UiState];

/** A setting that is on or off. */
function Toggle({ of, label, note }: { of: Switch; label: string; note?: string }) {
    const on = useUi((s) => s[of]);
    const set = useUi((s) => s.set);
    return (
        <Line label={label} {...(note ? { note } : {})}>
            {(noteId) => (
                <input
                    type="checkbox"
                    checked={on}
                    aria-describedby={noteId}
                    onChange={(e) => set({ [of]: e.target.checked })}
                    className="switch"
                />
            )}
        </Line>
    );
}

const select = "h-8 touch:h-10 min-w-0 max-w-[60%] shrink-0 rounded-lg border border-edge bg-page px-2 font-normal";

/** The choice of what notifications show, which also asks the browser for permission. */
function Notifications() {
    const alerts = useUi((s) => s.alerts);
    const set = useUi((s) => s.set);
    const [blocked, setBlocked] = useState(false);
    const choose = async (value: Alerts) => {
        const allowed =
            value === "off" || ("Notification" in window && (await Notification.requestPermission()) === "granted");
        setBlocked(!allowed);
        if (allowed) set({ alerts: value });
    };
    return (
        <Group title="Notifications">
            <Line label="Notifications" note="Only while Beepette is open in this browser.">
                {(noteId) => (
                    <select
                        data-first
                        value={alerts}
                        aria-describedby={noteId}
                        onChange={(e) => {
                            const value = ALERTS.find(([v]) => v === e.target.value)?.[0];
                            if (value) void choose(value);
                        }}
                        className={select}
                    >
                        {ALERTS.map(([value, label]) => (
                            <option key={value} value={value}>
                                {label}
                            </option>
                        ))}
                    </select>
                )}
            </Line>
            {blocked && (
                <p role="alert" className="px-3 py-2.5 text-sm text-danger">
                    Your browser blocks notifications from this page. Allow them in its site settings, then try again.
                </p>
            )}
            {alerts !== "off" && <Toggle of="requestAlerts" label="Include message requests" />}
        </Group>
    );
}

/** The widths offered for the chat list, in pixels. */
const WIDTHS: [number, string][] = [
    [LIST.min, "Narrow"],
    [LIST.usual, "Normal"],
    [400, "Wide"],
];

/** The choice of the chat list's width, for people who can't drag the line beside it. */
function ListWidth() {
    const wanted = useUi((s) => s.listWidth);
    const set = useUi((s) => s.set);
    return (
        <Line label="Chat list width">
            {() => (
                <select value={wanted} onChange={(e) => set({ listWidth: Number(e.target.value) })} className={select}>
                    {!WIDTHS.some(([w]) => w === wanted) && <option value={wanted}>As dragged</option>}
                    {WIDTHS.map(([width, label]) => (
                        <option key={width} value={width}>
                            {label}
                        </option>
                    ))}
                </select>
            )}
        </Line>
    );
}

const TONE_NAMES = ["None", "Light", "Medium-light", "Medium", "Medium-dark", "Dark"];

/** The skin tone for emoji, shown on a hand. */
function SkinTone() {
    const tone = useUi((s) => s.skinTone);
    const set = useUi((s) => s.set);
    const name = useId();
    return (
        <div
            role="radiogroup"
            aria-label="Skin tone"
            className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-3 py-2 text-sm font-medium"
        >
            Skin tone
            <span className="flex">
                {(["", ...TONES] as const).map((t, i) => (
                    <span
                        key={t}
                        className="relative grid size-8 place-items-center rounded-md border-2 border-transparent text-lg hover:bg-hover has-checked:border-accent has-checked:bg-tint has-focus-visible:outline-2 has-focus-visible:outline-offset-1 has-focus-visible:outline-accent"
                    >
                        <span aria-hidden>{toned("👋", t)}</span>
                        <input
                            type="radio"
                            name={name}
                            title={TONE_NAMES[i]}
                            aria-label={TONE_NAMES[i]}
                            checked={tone === t}
                            onChange={() => set({ skinTone: t })}
                            className="absolute inset-0 size-full opacity-0"
                        />
                    </span>
                ))}
            </span>
        </div>
    );
}

/** The reaction that a double click or a double tap on a message adds. */
function DoubleClick() {
    const press = useTouch() ? "Double-tap" : "Double-click";
    const chosen = useUi((s) => s.doubleClick);
    const tone = useUi((s) => s.skinTone);
    const set = useUi((s) => s.set);
    return (
        <Line label={`${press} a message to react`} note={`Others see it at once. ${press} again to take it back.`}>
            {(noteId) => (
                <select
                    value={chosen}
                    aria-describedby={noteId}
                    onChange={(e) => set({ doubleClick: e.target.value })}
                    className={select}
                >
                    <option value="">Off</option>
                    {QUICK.map((k) => (
                        <option key={k} value={k}>
                            {toned(k, tone)}
                        </option>
                    ))}
                </select>
            )}
        </Line>
    );
}

/** The dialog with the person's settings. */
export function Settings({ onClose }: { onClose: () => void }) {
    const touch = useTouch();
    const phone = usePhone();
    return (
        <Modal label="Settings" onClose={onClose} className="my-auto w-[min(34rem,calc(100vw-2rem))]">
            <div className="flex max-h-[calc(100dvh-2rem)] flex-col p-5 max-[490px]:px-4 max-[490px]:py-2">
                <h2 className="shrink-0 text-title font-semibold">Settings</h2>
                <div className="-mr-3 overflow-y-auto pr-3 pb-1 [scrollbar-width:thin]">
                    <Notifications />
                    <Group title="Writing">
                        <Toggle
                            of="enterSends"
                            label="Send with Enter"
                            note={`When off, Enter starts a new line.${touch ? "" : ` ${MOD}+Enter always sends.`}`}
                        />
                        <Toggle
                            of="markers"
                            label="Format messages when sent"
                            note="Turns **bold**, *italic*, ~~struck~~, `code` and ||hidden|| words into formatting where the network supports it."
                        />
                    </Group>
                    <Group title="Chats">
                        <Toggle
                            of="archiveOnReply"
                            label="Archive chats when you reply"
                            note="Once your message has been sent. Pinned chats stay, and a new message brings a chat back."
                        />
                        <Toggle
                            of="readOnArchive"
                            label="Mark chats as read when you archive them"
                            note="Others may see that you read their messages."
                        />
                        <Toggle
                            of="showDeleted"
                            label="Show deleted messages"
                            note="Leaves a note where a message was deleted or disappeared."
                        />
                        {!phone && <Toggle of="letterKeys" label="Use single-letter shortcuts" />}
                        {!phone && <ListWidth />}
                    </Group>
                    <Group title="Photos and GIFs">
                        <Toggle
                            of="autoLoad"
                            label="Load photos automatically"
                            note="When off, photos and GIFs from others wait until you press them."
                        />
                        <Toggle
                            of="autoplay"
                            label="Play GIFs automatically"
                            note="They always wait if your device asks for less motion."
                        />
                    </Group>
                    <Group title="Emoji and reactions">
                        <SkinTone />
                        <DoubleClick />
                    </Group>
                    <SearchSetting />
                    <LockSetting />
                    <Report />
                    <About />
                </div>
                <SignOut>
                    <button
                        type="button"
                        onClick={onClose}
                        className="h-8 touch:h-10 rounded-lg bg-accent px-3 text-sm font-medium text-on-accent"
                    >
                        Close
                    </button>
                </SignOut>
            </div>
        </Modal>
    );
}
