import { Menu } from "@base-ui/react/menu";
import { Check, ListFilter } from "lucide-react";
import { unreadTotals } from "../domain/inbox.ts";
import { useInbox } from "./data.ts";
import { filterName, UNREAD_KEY, WHAT, WHO } from "./filters.ts";
import { useUi, useParts } from "./state.ts";
import { MenuPanel } from "./Panel.tsx";

/** One part of the filter, of which one choice applies. */
function Part<T extends string>({
    label,
    items,
    value,
    unread = 0,
    onPick,
}: {
    label: string;
    items: readonly { id: T; label: string }[];
    value: T;
    /** How many chats are unread, without the muted ones. Zero where the list has no number. */
    unread?: number;
    onPick: (id: T) => void;
}) {
    const letterKeys = useUi((s) => s.letterKeys);
    return (
        <Menu.RadioGroup aria-label={label} value={value} onValueChange={onPick}>
            {items.map((i) => (
                <Menu.RadioItem key={i.id} value={i.id} closeOnClick className="pick menu-item">
                    <span className="flex-1">{i.label}</span>
                    {i.id === "unread" && unread > 0 && <span className="text-xs text-soft">{unread}</span>}
                    {i.id === "unread" && letterKeys && <kbd className="key touch:hidden">{UNREAD_KEY}</kbd>}
                    <span className="w-4">
                        <Menu.RadioItemIndicator>
                            <Check size={15} />
                        </Menu.RadioItemIndicator>
                    </span>
                </Menu.RadioItem>
            ))}
        </Menu.RadioGroup>
    );
}

/** Narrows the list on screen. While it does, the button says to what, so that no chat goes missing unnoticed. */
export function FilterMenu() {
    const { all } = useInbox();
    const { view, network, label, filter, set } = useParts("view", "network", "label", "filter", "set");
    // The same number as on the inbox, its networks and labels. Other lists have none there either.
    const totals = unreadTotals(all);
    const outside = network ? totals.byNetwork.get(network) : totals.all;
    const unread = label ? totals.byLabel.get(label) : outside;
    const name = filterName(filter);
    return (
        <Menu.Root>
            <Menu.Trigger
                title="Filter chats"
                aria-label={name ? `Filter chats: ${name}` : "Filter chats"}
                className={`ml-auto flex h-8 min-w-8 touch:h-10 touch:min-w-10 items-center justify-center gap-1.5 rounded-lg px-2 ${name ? "bg-tint text-sm font-medium" : "shrink-0 text-soft hover:bg-hover hover:text-ink"}`}
            >
                <ListFilter size={16} className="shrink-0" />
                {name && <span className="truncate">{name}</span>}
            </Menu.Trigger>
            <MenuPanel align="end" sideOffset={4}>
                <Part
                    label="What to show"
                    items={WHAT}
                    value={filter.what ?? ""}
                    unread={view === "inbox" ? (unread ?? 0) : 0}
                    onPick={(what) => set({ filter: { ...filter, what: what || undefined } })}
                />
                <Menu.Separator className="my-1 h-px bg-line" />
                <Part
                    label="Kind of chat"
                    items={WHO}
                    value={filter.who ?? ""}
                    onPick={(who) => set({ filter: { ...filter, who: who || undefined } })}
                />
            </MenuPanel>
        </Menu.Root>
    );
}
