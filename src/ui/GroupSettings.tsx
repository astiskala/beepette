import { Pencil, Trash2, UserPlus } from "lucide-react";
import { canEditGroup } from "../domain/allowed.ts";
import type { Chat } from "../domain/types.ts";
import { useSnapshot } from "./data.ts";
import { useUi } from "./state.ts";

/** What the person can change about a chat itself, where its network and their rights allow it. */
export function GroupSettings({ chat, alone, onAction }: { chat: Chat; alone: boolean; onAction?: () => void }) {
    const { changes } = useSnapshot();
    if (changes !== "on" || chat.route.state !== "clear") return null;
    const rules = (chat.group ? chat.capabilities.group : undefined) ?? {};
    const ask = (what: "edit" | "add" | "delete") => {
        onAction?.();
        useUi.setState({ asking: { what, chatId: chat.id } });
    };
    return (
        <div className="mt-3 flex flex-wrap gap-2 empty:hidden">
            {canEditGroup(chat) && (
                <button type="button" className="side-btn" onClick={() => ask("edit")}>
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
