import { About } from "./About.tsx";
import { useState } from "react";
import { LIST } from "./layout.ts";
import { LockSetting } from "./LockSetting.tsx";
import { Modal } from "./Modal.tsx";
import { Report } from "./Report.tsx";
import { SignOut } from "./SignOut.tsx";
import { useUi, type Alerts } from "./state.ts";

const ALERTS: [Alerts, string][] = [
    ["off", "Off"],
    ["name", "Show who wrote"],
    ["text", "Show who wrote and the message"],
];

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
        <section className="mt-3">
            <label className="flex items-center justify-between gap-3 text-sm font-medium max-[490px]:flex-col max-[490px]:items-stretch max-[490px]:gap-1.5">
                Notifications
                <select
                    value={alerts}
                    onChange={(e) => {
                        const value = ALERTS.find(([v]) => v === e.target.value)?.[0];
                        if (value) void choose(value);
                    }}
                    className="h-8 min-w-0 max-w-full rounded-lg border border-edge bg-page px-2 font-normal"
                >
                    {ALERTS.map(([value, label]) => (
                        <option key={value} value={value}>
                            {label}
                        </option>
                    ))}
                </select>
            </label>
            <p className="mt-1 text-sm text-soft">Only while Beepette is open in this browser.</p>
            {blocked && (
                <p role="alert" className="mt-1 text-sm text-danger">
                    Your browser blocks notifications from this page. Allow them in its site settings, then try again.
                </p>
            )}
        </section>
    );
}

const WIDTHS: [number, string][] = [
    [LIST.min, "Narrow"],
    [LIST.usual, "Normal"],
    [400, "Wide"],
];

/** The same as dragging the line beside the list, for people who can't drag. */
function ListWidth() {
    const wanted = useUi((s) => s.listWidth);
    const set = useUi((s) => s.set);
    return (
        <label className="mt-3 flex items-center justify-between gap-3 text-sm font-medium">
            Chat list width
            <select
                value={wanted}
                onChange={(e) => set({ listWidth: Number(e.target.value) })}
                className="h-8 min-w-0 max-w-full rounded-lg border border-edge bg-page px-2 font-normal"
            >
                {!WIDTHS.some(([w]) => w === wanted) && <option value={wanted}>As dragged</option>}
                {WIDTHS.map(([width, label]) => (
                    <option key={width} value={width}>
                        {label}
                    </option>
                ))}
            </select>
        </label>
    );
}

/** The dialog with the person's settings. */
export function Settings({ onClose }: { onClose: () => void }) {
    const letterKeys = useUi((s) => s.letterKeys);
    const markers = useUi((s) => s.markers);
    const archiveOnReply = useUi((s) => s.archiveOnReply);
    const set = useUi((s) => s.set);
    return (
        <Modal label="Settings" onClose={onClose} className="my-auto w-[min(28rem,calc(100vw-2rem))]">
            <div className="flex max-h-[calc(100dvh-2rem)] flex-col p-5 max-[490px]:px-4 max-[490px]:py-2">
                <div className="overflow-y-auto">
                    <h2 className="text-title font-semibold">Settings</h2>
                    <Notifications />
                    <label className="mt-3 flex min-h-6 items-center gap-2 text-sm font-medium">
                        <input
                            type="checkbox"
                            checked={markers}
                            onChange={(e) => set({ markers: e.target.checked })}
                            className="size-4 accent-(--accent)"
                        />
                        Format messages when sent
                    </label>
                    <p className="mt-1 ml-6 text-sm text-soft">
                        Turns **bold**, *italic*, ~~struck~~, `code` and ||hidden|| words into formatting where the
                        network supports it.
                    </p>
                    <label className="mt-3 flex min-h-6 items-center gap-2 text-sm font-medium">
                        <input
                            type="checkbox"
                            checked={letterKeys}
                            onChange={(e) => set({ letterKeys: e.target.checked })}
                            className="size-4 accent-(--accent)"
                        />
                        Use single-letter shortcuts
                    </label>
                    <label className="mt-3 flex min-h-6 items-center gap-2 text-sm font-medium">
                        <input
                            type="checkbox"
                            checked={archiveOnReply}
                            onChange={(e) => set({ archiveOnReply: e.target.checked })}
                            className="size-4 accent-(--accent)"
                        />
                        Archive chats when you reply
                    </label>
                    <p className="mt-1 ml-6 text-sm text-soft">
                        Once your message has been sent. Pinned chats stay, and a new message brings a chat back.
                    </p>
                    <ListWidth />
                    <LockSetting />
                    <Report />
                    <About />
                </div>
                <SignOut>
                    <button
                        type="button"
                        onClick={onClose}
                        className="h-8 rounded-lg bg-accent px-3 text-sm font-medium text-on-accent"
                    >
                        Close
                    </button>
                </SignOut>
            </div>
        </Modal>
    );
}
