import { Menu } from "@base-ui/react/menu";
import type { ChatAction } from "./chatActions.ts";
import { useUi } from "./state.ts";

/** What can be done to a chat, as the lines of a menu. `before` runs ahead of each. */
export function ActionItems({
    of,
    before,
}: {
    of: Pick<ChatAction, "icon" | "label" | "key" | "danger" | "run">[];
    before?: (() => void) | undefined;
}) {
    const letterKeys = useUi((s) => s.letterKeys);
    return of.map((a) => (
        <Menu.Item
            key={a.label}
            className={`pick menu-item ${a.danger ? "text-danger" : ""}`}
            onClick={() => {
                before?.();
                a.run();
            }}
        >
            <a.icon size={15} className={a.danger ? "" : "text-soft"} />
            <span className="flex-1">{a.label}</span>
            {a.key && letterKeys && <kbd className="key touch:hidden">{a.key}</kbd>}
        </Menu.Item>
    ));
}
