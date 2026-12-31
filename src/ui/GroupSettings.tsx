import { Pencil, Trash2, UserPlus } from "lucide-react";
import { useState } from "react";
import type { Chat, GroupRules } from "../domain/types.ts";
import { Label } from "./bits.tsx";
import { useSnapshot, useSource } from "./data.ts";
import { useUi } from "./state.ts";
import { useTask } from "./useTask.ts";

/** Changes a group's name and description, whichever the person may change. */
function Edit({ chat, rules, onDone }: { chat: Chat; rules: GroupRules; onDone: () => void }) {
    const source = useSource();
    const [name, setName] = useState(chat.name);
    const [about, setAbout] = useState(chat.about ?? "");
    const { busy, error, run } = useTask();
    const [newName, newAbout] = [name.trim(), about.trim()];
    const change = {
        ...(rules.name && newName !== chat.name ? { name: newName } : {}),
        ...(rules.about && newAbout !== (chat.about ?? "") ? { about: newAbout } : {}),
    };
    const ready = !busy && newName !== "" && Object.keys(change).length > 0;
    return (
        <form
            className="mt-3 space-y-2 text-sm font-medium"
            onSubmit={(e) => {
                e.preventDefault();
                if (ready) {
                    run(async () => {
                        await source.editGroup(chat.id, change);
                        onDone();
                    });
                }
            }}
        >
            {rules.name && (
                <label className="block">
                    Group name
                    <input className="field mt-1" value={name} onChange={(e) => setName(e.target.value)} />
                </label>
            )}
            {rules.about && (
                <label className="block">
                    Description
                    <textarea
                        rows={3}
                        className="field mt-1"
                        value={about}
                        onChange={(e) => setAbout(e.target.value)}
                    />
                </label>
            )}
            <p className="text-xs font-normal text-soft">Everyone in the group sees the change.</p>
            {error && (
                <p role="alert" className="text-xs font-normal text-danger">
                    {error}
                </p>
            )}
            <div className="dialog-buttons">
                <button type="button" className="btn" onClick={onDone}>
                    Cancel
                </button>
                <button type="submit" className="btn btn-main" disabled={!ready}>
                    <Label busy={busy} now="Saving">
                        Save
                    </Label>
                </button>
            </div>
        </form>
    );
}

/** What the person can change about a chat itself, where its network and their rights allow it. */
export function GroupSettings({ chat, alone, onAction }: { chat: Chat; alone: boolean; onAction?: () => void }) {
    const { changes } = useSnapshot();
    const [editing, setEditing] = useState(false);
    if (changes !== "on" || chat.route.state !== "clear") return null;
    const rules = (chat.group ? chat.capabilities.group : undefined) ?? {};
    const ask = (what: "add" | "delete") => {
        onAction?.();
        useUi.setState({ asking: { what, chatId: chat.id } });
    };
    if (editing) return <Edit chat={chat} rules={rules} onDone={() => setEditing(false)} />;
    return (
        <div className="mt-3 flex flex-wrap gap-2 empty:hidden">
            {(rules.name ?? rules.about) && (
                <button type="button" className="side-btn" onClick={() => setEditing(true)}>
                    <Pencil size={15} /> Edit group
                </button>
            )}
            {rules.add && (
                <button type="button" className="side-btn" onClick={() => ask("add")}>
                    <UserPlus size={15} /> Add someone
                </button>
            )}
            {/* A merged chat would be left with a hole in it. */}
            {alone && chat.capabilities.deleteChat && (
                <button type="button" className="side-btn text-danger" onClick={() => ask("delete")}>
                    <Trash2 size={15} /> {chat.group ? "Leave and delete" : "Delete chat"}
                </button>
            )}
        </div>
    );
}
