import { useState } from "react";
import { canMerge, mergeOptions, type Conversation } from "../domain/inbox.ts";
import { ConversationFace } from "./bits.tsx";
import { placesOf, useInbox, useSnapshot, useSource } from "./data.ts";
import { addTo, merge } from "./merging.ts";
import { Modal } from "./Modal.tsx";
import { useUi } from "./state.ts";
import { useTask } from "./useTask.ts";

/** Closes the dialog. */
const close = () => useUi.getState().set({ merging: undefined });

/** A chat that can be picked to merge. */
function Option({ c, picked, onToggle }: { c: Conversation; picked: boolean; onToggle: () => void }) {
    const { dir } = useInbox();
    return (
        <label className="flex min-h-11 items-center gap-3.5 rounded-lg px-2.5 py-1.5 hover:bg-hover">
            <input type="checkbox" checked={picked} onChange={onToggle} className="size-4 accent-accent" />
            <ConversationFace c={c} size={28} />
            <span className="min-w-0 flex-1 truncate">{c.name}</span>
            <span className="max-w-[45%] truncate text-xs text-soft">
                {placesOf(c, dir).short}
                {c.archived && ", archived"}
            </span>
        </label>
    );
}

/** Puts the number of merged chats that a plan includes in words. */
const allowance = (n: number) => (n === 1 ? "one merged chat" : `${n} merged chats`);

/** Makes a merged chat from this one, or adds to it if it is one already. */
function Picker({ c }: { c: Conversation }) {
    const source = useSource();
    const { all, byId, dir } = useInbox();
    const { merged, maxMerged } = useSnapshot();
    const [query, setQuery] = useState("");
    const [ids, setIds] = useState<string[]>([]);
    const [name, setName] = useState(c.name);
    const { busy, error, run } = useTask();
    const full = !c.merged && maxMerged !== undefined && merged.length >= maxMerged;
    const options = mergeOptions(all, c.name, [c.id], query);
    // A chat that was merged elsewhere meanwhile drops out.
    const picked = ids.flatMap((id) => byId.get(id) ?? []).filter(canMerge);
    const toggle = (id: string) => setIds(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
    const save = async () => {
        await (c.merged ? addTo(source, c, picked) : merge(source, name.trim(), [c, ...picked]));
        close();
    };
    return (
        <form
            className="flex max-h-[76vh] flex-col p-5"
            onSubmit={(e) => {
                e.preventDefault();
                if (picked.length && !busy) run(save);
            }}
        >
            <h2 className="text-title font-semibold">{c.merged ? `Add to ${c.name}` : `Merge ${c.name} with`}</h2>
            {full ? (
                <p className="mt-2 text-sm">
                    Your Beeper plan allows {allowance(maxMerged)}, and you already have {merged.length}. Split one
                    first to make another.
                </p>
            ) : (
                <>
                    <p className="mt-1 text-sm text-soft">
                        The chats show as one here and in Beeper. The other person doesn't see it, and you can split
                        them again.
                    </p>
                    <input
                        // The dialog opens to search.
                        autoFocus
                        type="search"
                        aria-label="Find a chat"
                        placeholder="Find a chat"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        className="mt-3 h-9 shrink-0 rounded-lg border border-edge bg-transparent px-3 text-sm placeholder:text-soft"
                    />
                    <div role="group" aria-label="Chats" className="mt-2 min-h-24 flex-1 overflow-y-auto text-sm">
                        {options.map((o) => (
                            <Option key={o.id} c={o} picked={ids.includes(o.id)} onToggle={() => toggle(o.id)} />
                        ))}
                        {options.length === 0 && (
                            <p className="py-6 text-center text-soft">No direct chat with that name.</p>
                        )}
                    </div>
                    {picked.length > 0 && (
                        <p className="mt-2 text-sm">
                            Chosen: {picked.map((p) => `${p.name} (${placesOf(p, dir).short})`).join(", ")}
                        </p>
                    )}
                    {!c.merged && (
                        <label className="mt-3 flex items-center gap-3 text-sm font-medium">
                            Name
                            <input
                                value={name}
                                onChange={(e) => setName(e.target.value)}
                                className="h-9 min-w-0 flex-1 rounded-lg border border-edge bg-transparent px-3 font-normal"
                            />
                        </label>
                    )}
                </>
            )}
            {error && (
                <p role="alert" className="mt-2 text-sm text-danger">
                    {error}
                </p>
            )}
            <div className="mt-4 flex justify-end gap-2 text-sm font-medium">
                <button type="button" className="rounded-lg px-3 py-1.5 hover:bg-hover" onClick={close}>
                    {full ? "Close" : "Cancel"}
                </button>
                {!full && (
                    <button
                        type="submit"
                        disabled={busy || !picked.length}
                        className="rounded-lg bg-accent px-3 py-1.5 text-on-accent disabled:opacity-60"
                    >
                        {c.merged ? "Add" : "Merge"}
                    </button>
                )}
            </div>
        </form>
    );
}

/** The dialog to merge a chat with others. Shows nothing until a chat is being merged. */
export function MergeDialog() {
    const { byId } = useInbox();
    const c = byId.get(useUi((s) => s.merging) ?? "");
    if (!c) return null;
    return (
        <Modal
            label={c.merged ? `Add to ${c.name}` : "Merge chats"}
            onClose={close}
            className="my-auto w-[min(28rem,calc(100vw-2rem))]"
        >
            <Picker c={c} />
        </Modal>
    );
}
