import type { Message } from "../domain/types.ts";
import { layoutTimeline } from "../domain/timeline.ts";
import { LIST } from "./layout.ts";
import { USUAL } from "./look.ts";
import { MessageRow } from "./Message.tsx";
import { Choice, Group, Line } from "./SettingParts.tsx";
import { useUi, type Contrast, type Density, type Motion, type TextSize, type Theme, useParts } from "./state.ts";
import { usePhone } from "./touch.ts";

const THEMES: [Theme, string][] = [
    ["system", "Same as device"],
    ["light", "Light"],
    ["dark", "Dark"],
];
const SIZES: [TextSize, string][] = [
    ["small", "Small"],
    ["usual", "Default"],
    ["large", "Large"],
    ["largest", "Extra large"],
];
const DENSITIES: [Density, string][] = [
    ["compact", "Compact"],
    ["comfortable", "Comfortable"],
    ["spacious", "Spacious"],
];
const MOTIONS: [Motion, string][] = [
    ["system", "Same as device"],
    ["less", "Reduced"],
];
const CONTRASTS: [Contrast, string][] = [
    ["system", "Same as device"],
    ["more", "Higher"],
];

/** The widths offered for the chat list, in pixels. */
const WIDTHS: [number, string][] = [
    [LIST.min, "Narrow"],
    [LIST.usual, "Default"],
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

const AT = new Date(2026, 0, 5, 9, 30).getTime();
/** An invented message for the preview. */
const says = (n: number, mine: boolean, text: string, rest: Partial<Message> = {}): Message => ({
    id: `preview-${n}`,
    chatId: "preview",
    senderId: mine ? "me" : "sam",
    senderName: mine ? "You" : "Sam",
    mine,
    at: AT + n * 60_000,
    body: { kind: "text", text },
    ...rest,
});
const EXAMPLE = layoutTimeline([
    says(0, false, "Are you coming to the market on Saturday?"),
    says(1, false, "They have the good bread again."),
    says(2, true, "Yes! Save me a loaf if I'm late.", { delivery: "delivered" }),
]);
const NOTHING = { reply: false, thread: false, react: false, edit: false, remove: false, vote: false };

/** How messages look with these settings. It is only a picture: nothing in it can be pressed. */
const Example = () => (
    <div role="img" aria-label="How messages look" className="pointer-events-none px-3 pb-3 select-none">
        <div className="message-text @container" aria-hidden inert>
            {EXAMPLE.map((row) => (
                <MessageRow
                    key={row.message.id}
                    row={row}
                    showSender={false}
                    can={NOTHING}
                    remindAt={undefined}
                    thread={undefined}
                    toolbar={null}
                />
            ))}
        </div>
    </div>
);

/** How large, how close together, how lively and how strong everything looks in this browser. */
export function DisplaySetting() {
    const { theme, textSize, density, motion, contrast, set } = useParts(
        "theme",
        "textSize",
        "density",
        "motion",
        "contrast",
        "set",
    );
    const phone = usePhone();
    return (
        <Group title="Display">
            <Choice label="Theme" value={theme} from={THEMES} onChoose={(v) => set({ theme: v })} />
            <Choice label="Message text size" value={textSize} from={SIZES} onChoose={(v) => set({ textSize: v })} />
            <Choice label="Spacing" value={density} from={DENSITIES} onChoose={(v) => set({ density: v })} />
            <Example />
            {!phone && <ListWidth />}
            <Choice label="Contrast" value={contrast} from={CONTRASTS} onChoose={(v) => set({ contrast: v })} />
            <Choice label="Motion" value={motion} from={MOTIONS} onChoose={(v) => set({ motion: v })} />
            <div className="px-3 py-2.5">
                <button type="button" className="side-btn" onClick={() => set(USUAL)}>
                    Reset display settings
                </button>
            </div>
        </Group>
    );
}
