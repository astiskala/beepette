import { About } from "./About.tsx";
import { ChevronRight } from "lucide-react";
import { useId } from "react";
import { QUICK, TONES, toned } from "../domain/emoji.ts";
import { DisplaySetting } from "./DisplaySetting.tsx";
import { MOD } from "./keys.ts";
import { LIST } from "./layout.ts";
import { LockSetting } from "./LockSetting.tsx";
import { Modal } from "./Modal.tsx";
import { Notifications } from "./NotificationSetting.tsx";
import { Report } from "./Report.tsx";
import { SearchSetting } from "./SearchSetting.tsx";
import { SignOut } from "./SignOut.tsx";
import { Group, Line, Toggle } from "./SettingParts.tsx";
import { useUi } from "./state.ts";
import { usePhone, useTouch } from "./touch.ts";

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
                <select value={wanted} onChange={(e) => set({ listWidth: Number(e.target.value) })} className="choice">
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
                            note="They always wait when motion is reduced."
                        />
                    </Group>
                    <Group title="Emoji and reactions">
                        <SkinTone />
                        <DoubleClick />
                    </Group>
                    <SearchSetting />
                    <Group title="Problems">
                        <button
                            type="button"
                            onClick={() => useUi.getState().set({ dialog: "health" })}
                            className="flex min-h-11 w-full items-center justify-between gap-4 rounded-xl px-3 text-left text-sm font-medium hover:bg-hover"
                        >
                            Connection health
                            <ChevronRight size={16} className="shrink-0 text-soft" />
                        </button>
                    </Group>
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
