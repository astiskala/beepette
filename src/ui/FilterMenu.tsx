import { Menu } from "@base-ui/react/menu";
import { Check, ListFilter } from "lucide-react";
import { filterName, WHAT, WHO } from "./filters.ts";
import { useUi } from "./state.ts";

/** One part of the filter, of which one choice applies. */
function Part<T extends string>({
    label,
    items,
    value,
    onPick,
}: {
    label: string;
    items: readonly { id: T; label: string }[];
    value: T;
    onPick: (id: T) => void;
}) {
    return (
        <Menu.RadioGroup aria-label={label} value={value} onValueChange={onPick}>
            {items.map((i) => (
                <Menu.RadioItem key={i.id} value={i.id} closeOnClick className="pick menu-item">
                    <span className="flex-1">{i.label}</span>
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
    const filter = useUi((s) => s.filter);
    const set = useUi((s) => s.set);
    const name = filterName(filter);
    return (
        <Menu.Root>
            <Menu.Trigger
                title="Filter chats"
                aria-label={name ? `Filter chats: ${name}` : "Filter chats"}
                className={`ml-auto flex h-8 min-w-8 items-center justify-center gap-1.5 rounded-lg px-2 ${name ? "bg-tint text-sm font-medium" : "shrink-0 text-soft hover:bg-hover hover:text-ink"}`}
            >
                <ListFilter size={16} className="shrink-0" />
                {name && <span className="truncate">{name}</span>}
            </Menu.Trigger>
            <Menu.Portal>
                <Menu.Positioner align="end" sideOffset={4} className="z-50 outline-none">
                    <Menu.Popup className="menu">
                        <Part
                            label="What to show"
                            items={WHAT}
                            value={filter.what ?? ""}
                            onPick={(what) => set({ filter: { ...filter, what: what || undefined } })}
                        />
                        <Menu.Separator className="my-1 h-px bg-line" />
                        <Part
                            label="Kind of chat"
                            items={WHO}
                            value={filter.who ?? ""}
                            onPick={(who) => set({ filter: { ...filter, who: who || undefined } })}
                        />
                    </Menu.Popup>
                </Menu.Positioner>
            </Menu.Portal>
        </Menu.Root>
    );
}
