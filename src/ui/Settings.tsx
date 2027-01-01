import { About } from "./About.tsx";
import { useContext, useId } from "react";
import { QUICK, TONES, toned } from "../domain/emoji.ts";
import { DisplaySetting } from "./DisplaySetting.tsx";
import { MOD } from "./keys.ts";
import { LockSetting } from "./LockSetting.tsx";
import { DialogHead, Modal } from "./Modal.tsx";
import { Notifications } from "./NotificationSetting.tsx";
import { Report } from "./Report.tsx";
import { SignOut } from "./SignOut.tsx";
import { Group, Line, Toggle, Way } from "./SettingParts.tsx";
import { SessionContext } from "./session.ts";
import { offersUsage } from "./health.ts";
import { UsageSetting } from "./UsageSetting.tsx";
import { useUi } from "./state.ts";
import { Troubleshooting } from "./Troubleshooting.tsx";
import { usePhone, useTouch } from "./touch.ts";
import { useSections } from "./useSections.ts";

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
                    className="choice"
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

/** The parts of the settings, by their titles and in their order. The demo has nothing to lock. */
const partsOf = (phone: boolean, signedIn: boolean): string[] => [
    "Notifications",
    "Display",
    "Writing",
    "Chats",
    "Photos and GIFs",
    "Emoji and reactions",
    ...(phone ? [] : ["Keyboard"]),
    ...(signedIn ? ["Passphrase lock"] : []),
    ...(signedIn && offersUsage() ? ["Data and privacy"] : []),
    "Troubleshooting",
    "Feedback",
];

/** The dialog with the person's settings. Where there is room, a list beside them leads to each part. */
export function Settings({ onClose }: { onClose: () => void }) {
    const touch = useTouch();
    const phone = usePhone();
    const signedIn = !!useContext(SessionContext);
    const start = useUi((s) => (s.settingsAt === "troubleshooting" ? "Troubleshooting" : undefined));
    const { box, now, onScroll, go } = useSections("Notifications", start);
    return (
        <Modal label="Settings" onClose={onClose} className="my-auto w-[min(34rem,calc(100vw-2rem))] md:w-[46rem]">
            {/* As tall as browsers let a dialog be, less its border. Any taller, and going to a part would move the title too. */}
            <div className="flex max-h-[calc(100dvh-2.5rem)] flex-col">
                <DialogHead title="Settings" onClose={onClose} />
                <div className="flex min-h-0">
                    <nav
                        aria-label="Settings"
                        className="hidden w-48 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-line p-3 md:flex"
                    >
                        {partsOf(phone, signedIn).map((name) => (
                            <button
                                key={name}
                                type="button"
                                aria-current={name === now ? "true" : undefined}
                                onClick={() => go(name)}
                                className="min-h-8 shrink-0 rounded-lg px-2.5 text-left text-sm hover:bg-hover aria-[current]:bg-tint aria-[current]:font-medium touch:min-h-10"
                            >
                                {name}
                            </button>
                        ))}
                    </nav>
                    <div ref={box} onScroll={onScroll} className="dialog-body flex-1">
                        <Notifications />
                        <DisplaySetting />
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
                        </Group>
                        <Group title="Photos and GIFs">
                            <Toggle
                                of="autoLoad"
                                label="Load photos automatically"
                                note="When off, photos and GIFs from others wait until you press them. They also wait while your browser saves data."
                            />
                            <Toggle
                                of="autoplay"
                                label="Play GIFs automatically"
                                note="They always wait when motion is reduced."
                            />
                        </Group>
                        <Group title="Emoji and reactions">
                            <SkinTone />
                            <DoubleClick />
                        </Group>
                        {!phone && (
                            <Group title="Keyboard">
                                <Toggle of="letterKeys" label="Use single-letter shortcuts" />
                                <Way label="Show shortcuts" onClick={() => useUi.getState().set({ dialog: "help" })} />
                            </Group>
                        )}
                        <LockSetting />
                        {signedIn && offersUsage() && (
                            <Group title="Data and privacy">
                                <UsageSetting />
                            </Group>
                        )}
                        <Troubleshooting />
                        <Report />
                        <About />
                    </div>
                </div>
                <SignOut />
            </div>
        </Modal>
    );
}
