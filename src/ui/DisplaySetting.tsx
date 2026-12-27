import type { Message } from "../domain/types.ts";
import { layoutTimeline } from "../domain/timeline.ts";
import { USUAL } from "./look.ts";
import { MessageRow } from "./Message.tsx";
import { Choice, Group } from "./SettingParts.tsx";
import { useUi, type Contrast, type Density, type Motion, type TextSize } from "./state.ts";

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

const AT = new Date(2026, 0, 5, 9, 30).getTime();
/** An invented message for the preview. */
const says = (n: number, mine: boolean, text: string, rest: Partial<Message> = {}): Message => ({
    ...{ id: `preview-${n}`, chatId: "preview", senderId: mine ? "me" : "sam", senderName: mine ? "You" : "Sam" },
    ...{ mine, at: AT + n * 60_000, body: { kind: "text", text }, ...rest },
});
const EXAMPLE = layoutTimeline([
    says(0, false, "Are you coming to the market on Saturday?"),
    says(1, false, "They have the good bread again."),
    says(2, true, "Yes! Save me a loaf if I'm late.", { delivery: "delivered" }),
]);
const NOTHING = { reply: false, react: false, edit: false, remove: false, vote: false };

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
    const { textSize, density, motion, contrast, set } = useUi();
    return (
        <Group title="Display">
            <Choice label="Message text size" value={textSize} from={SIZES} onChoose={(v) => set({ textSize: v })} />
            <Choice label="Spacing" value={density} from={DENSITIES} onChoose={(v) => set({ density: v })} />
            <Example />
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
