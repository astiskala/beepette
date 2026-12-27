import { useState } from "react";
import type { Wanted } from "../domain/alerts.ts";
import { NetworkBadge } from "./bits.tsx";
import { chime } from "./chime.ts";
import { useInbox } from "./data.ts";
import { Group, Line, Toggle } from "./SettingParts.tsx";
import { useUi, type Alerts, type AlertSound } from "./state.ts";

/** The choices for what a notification shows, in the order they are offered. */
const ALERTS: [Alerts, string][] = [
    ["off", "Off"],
    ["name", "Who wrote"],
    ["text", "Who wrote and what"],
];
/** The choices for what notifies. */
const WANTED: [Wanted, string][] = [
    ["all", "All messages"],
    ["direct", "Direct chats and mentions"],
    ["mentions", "Mentions only"],
];
/** The choices for the sound. */
const SOUNDS: [AlertSound, string][] = [
    ["device", "Your device's"],
    ["chime", "Soft chime"],
    ["none", "None"],
];

/** A setting with a few choices. */
function Choice<T extends string>({
    label,
    note,
    value,
    from,
    first,
    onChoose,
}: {
    label: string;
    note?: string;
    value: T;
    from: [T, string][];
    /** It gets the focus when the settings open. */
    first?: true;
    onChoose: (value: T) => void;
}) {
    return (
        <Line label={label} {...(note ? { note } : {})}>
            {(noteId) => (
                <select
                    data-first={first}
                    value={value}
                    aria-describedby={noteId}
                    onChange={(e) => {
                        const chosen = from.find(([v]) => v === e.target.value)?.[0];
                        if (chosen) onChoose(chosen);
                    }}
                    className="choice"
                >
                    {from.map(([v, name]) => (
                        <option key={v} value={v}>
                            {name}
                        </option>
                    ))}
                </select>
            )}
        </Line>
    );
}

/** A switch for each network, for someone with chats on several. */
function Networks() {
    const { networks } = useInbox();
    const silent = useUi((s) => s.silentNetworks);
    const set = useUi((s) => s.set);
    if (networks.length < 2) return null;
    const on = networks.filter((n) => !silent.includes(n.id)).length;
    return (
        <details className="text-sm">
            <summary className="cursor-pointer px-3 py-2.5 font-medium">
                Networks{" "}
                <span className="font-normal text-soft">
                    ({on === networks.length ? "all" : `${on} of ${networks.length}`})
                </span>
            </summary>
            <div className="pb-1.5">
                {networks.map((n) => (
                    <label key={n.id} className="flex min-h-9 items-center gap-2.5 px-3 touch:min-h-11">
                        <NetworkBadge network={n} size={18} />
                        <span className="min-w-0 flex-1 truncate">{n.name}</span>
                        <input
                            type="checkbox"
                            checked={!silent.includes(n.id)}
                            onChange={(e) =>
                                set({
                                    silentNetworks: e.target.checked
                                        ? silent.filter((x) => x !== n.id)
                                        : [...silent, n.id],
                                })
                            }
                            className="switch"
                        />
                    </label>
                ))}
            </div>
        </details>
    );
}

/** Whether the browser lets this page notify. */
const permitted = (): boolean => "Notification" in window && Notification.permission === "granted";

/** What notifies on this device, what it shows and how it sounds. It also asks the browser for permission. */
export function Notifications() {
    const { alerts, alertsFor, alertSound, settingsAt, set } = useUi();
    const [refused, setRefused] = useState(false);
    const choose = async (value: Alerts) => {
        const allowed =
            value === "off" || ("Notification" in window && (await Notification.requestPermission()) === "granted");
        setRefused(!allowed);
        if (allowed) set({ alerts: value });
    };
    return (
        <Group title="Notifications">
            <Choice
                label="Notifications"
                note="Only while Beepette is open in this browser."
                value={alerts}
                from={ALERTS}
                {...(settingsAt ? {} : { first: true })}
                onChoose={(v) => void choose(v)}
            />
            {/* The browser can also take its permission back later. */}
            {(refused || (alerts !== "off" && !permitted())) && (
                <p role="alert" className="px-3 py-2.5 text-sm text-danger">
                    Your browser blocks notifications from this page. Allow them in its site settings, then try again.
                </p>
            )}
            {alerts !== "off" && (
                <>
                    <Choice
                        label="Notify about"
                        value={alertsFor}
                        from={WANTED}
                        onChoose={(v) => set({ alertsFor: v })}
                    />
                    <Networks />
                    <Toggle of="requestAlerts" label="Include message requests" />
                    <Choice
                        label="Sound"
                        value={alertSound}
                        from={SOUNDS}
                        onChoose={(v) => {
                            set({ alertSound: v });
                            if (v === "chime") void chime();
                        }}
                    />
                </>
            )}
        </Group>
    );
}
