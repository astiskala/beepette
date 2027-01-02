import type { Conversation } from "../domain/inbox.ts";
import type { Label } from "../domain/types.ts";
import { Unseen, type Source } from "../source/source.ts";
import { LabelBadge } from "./bits.tsx";
import { useInbox, useSource } from "./data.ts";
import { DialogHead, Modal } from "./Modal.tsx";
import { say } from "./notice.ts";
import { useUi } from "./state.ts";
import { useTask } from "./useTask.ts";

/** Closes the dialog. */
const close = () => useUi.getState().set({ asking: undefined });

/** Puts a conversation under a label or takes it out. A merged chat may be there as itself or through its chats. */
async function toggle(source: Source, c: Conversation, label: Label): Promise<void> {
    const inside = [c.id, ...c.chats.map((x) => x.id)].filter((id) => label.chatIds.includes(id));
    try {
        if (!inside.length) await source.label(label.id, c.id, true);
        for (const id of inside) await source.label(label.id, id, false);
    } catch (e) {
        if (!(e instanceof Unseen)) throw e;
        say(e.message);
    }
}

/** One label to tick or clear, which takes effect at once. */
function Choice({ c, label }: { c: Conversation; label: Label }) {
    const source = useSource();
    const { busy, error, run } = useTask();
    return (
        <>
            <label className="flex min-h-11 items-center gap-3.5 rounded-lg px-2.5 py-1.5 hover:bg-hover">
                <input
                    type="checkbox"
                    checked={c.labels.includes(label.id) !== busy}
                    aria-disabled={busy}
                    onChange={() => !busy && run(() => toggle(source, c, label))}
                    className="size-4 accent-accent"
                />
                <LabelBadge label={label} size={24} />
                <span className="min-w-0 flex-1 truncate">{label.name}</span>
            </label>
            {error && (
                <p role="alert" className="px-2.5 pb-2 text-danger">
                    {error}
                </p>
            )}
        </>
    );
}

/** Which of the person's labels a chat has. Shows nothing until that is asked. */
export function LabelDialog() {
    const asking = useUi((s) => s.asking);
    const { byId, labels } = useInbox();
    const c = asking?.what === "labels" ? byId.get(asking.chatId) : undefined;
    if (!c) return null;
    return (
        <Modal label="Labels" onClose={close} className="my-auto w-[min(26rem,calc(100vw-2rem))]">
            <DialogHead title={`Labels for ${c.name}`} onClose={close} />
            <div className="max-h-[60vh] overflow-y-auto p-2.5 text-sm">
                {labels.map((l) => (
                    <Choice key={l.id} c={c} label={l} />
                ))}
            </div>
        </Modal>
    );
}
