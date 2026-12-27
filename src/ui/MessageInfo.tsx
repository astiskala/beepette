import { X } from "lucide-react";
import { bodyText } from "../domain/preview.ts";
import type { Message } from "../domain/types.ts";
import { Modal } from "./Modal.tsx";
import { useUi } from "./state.ts";

/** The most names to show in a list. A group can have thousands of members. */
const MOST = 500;

/** A titled list of names, such as who has read a message. */
function Names({ title, list }: { title: string; list: string[] }) {
    return (
        <>
            <h3 className="mt-4 font-medium">
                {title} <span className="font-normal text-soft">{list.length}</span>
            </h3>
            <ul aria-label={title} className="mt-1 space-y-1 text-sm">
                {list.slice(0, MOST).map((name, i) => (
                    // Two people can share a name.
                    <li key={`${name} ${i}`} className="wrap-anywhere">
                        {name}
                    </li>
                ))}
            </ul>
            {list.length > MOST && <p className="mt-1 text-xs text-soft">and {list.length - MOST} more</p>}
        </>
    );
}

/** A dialog that says who has read a message and who reacted to it. */
export function MessageInfo({ m }: { m: Message }) {
    const close = () => useUi.setState({ about: undefined });
    const reactions = m.reactions?.flatMap((r) => (r.by ?? []).map((name) => `${r.label} ${name}`)) ?? [];
    return (
        <Modal label="About this message" onClose={close} className="my-auto w-[min(24rem,calc(100vw-2rem))]">
            <div className="max-h-[calc(100vh-4rem)] overflow-y-auto p-5">
                <div className="flex items-start gap-2">
                    <h2 className="flex-1 text-title font-semibold">About this message</h2>
                    <button type="button" className="icon-btn -mt-1" aria-label="Close" onClick={close}>
                        <X size={18} />
                    </button>
                </div>
                <p className="mt-2 line-clamp-3 border-l-2 border-line pl-2.5 text-sm">{bodyText(m.body)}</p>
                {!!m.seen?.length && <Names title="Seen by" list={m.seen} />}
                {reactions.length > 0 && <Names title="Reactions" list={reactions} />}
            </div>
        </Modal>
    );
}
