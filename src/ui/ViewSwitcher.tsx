import { Menu } from "@base-ui/react/menu";
import { Check, ChevronsUpDown } from "lucide-react";
import type { RefCallback } from "react";
import type { View } from "../domain/inbox.ts";
import { useInbox } from "./data.ts";
import { useParts } from "./state.ts";
import { usePhone } from "./touch.ts";
import { useViews } from "./useViews.ts";
import { MenuPanel } from "./Panel.tsx";

/**
 * Names the list on screen. It offers the others only where the rail can't: within a network or label, and on a phone.
 * `name` gets the element that can take the focus.
 */
export function ViewSwitcher({ name }: { name: RefCallback<HTMLElement> }) {
    const { dir, labels } = useInbox();
    const { view, network, label, letterKeys, set } = useParts("view", "network", "label", "letterKeys", "set");
    const named = labels.find((l) => l.id === label);
    const scope = { network, label: named?.id };
    const items = useViews(scope);
    const now = items.find((v) => v.id === view)?.label ?? "";
    const where = named?.name ?? (network && dir.networks.get(network)?.name);
    const phone = usePhone();
    if (!phone && !network && !label) {
        return (
            <h2
                ref={name}
                tabIndex={-1}
                className="-ml-1 flex h-8 touch:h-10 min-w-0 items-center rounded-lg px-2 text-title font-semibold tracking-tight"
            >
                <span className="truncate">{now}</span>
            </h2>
        );
    }
    return (
        <Menu.Root>
            <Menu.Trigger
                ref={name}
                aria-label={`Showing ${now}${where ? ` in ${where}` : ""}. Change`}
                className="-ml-1 flex h-8 touch:h-10 max-w-full min-w-0 items-center gap-1.5 rounded-lg px-2 hover:bg-hover"
            >
                <span className="truncate">
                    <span className="text-title font-semibold tracking-tight">{now}</span>
                    {where && <span className="text-sm text-soft"> in {where}</span>}
                </span>
                <ChevronsUpDown size={14} className="shrink-0 text-soft" />
            </Menu.Trigger>
            <MenuPanel align="start" sideOffset={4}>
                <Menu.RadioGroup value={view} onValueChange={(v: View) => set({ view: v })}>
                    {items.map((v) => (
                        <Menu.RadioItem key={v.id} value={v.id} closeOnClick className="pick menu-item">
                            <v.icon size={16} className="text-soft" />
                            <span className="flex-1">{v.label}</span>
                            {v.count > 0 && <span className="text-xs text-soft">{v.count}</span>}
                            {letterKeys && <kbd className="key touch:hidden">{v.key}</kbd>}
                            <span className="w-4">
                                <Menu.RadioItemIndicator>
                                    <Check size={15} />
                                </Menu.RadioItemIndicator>
                            </span>
                        </Menu.RadioItem>
                    ))}
                </Menu.RadioGroup>
            </MenuPanel>
        </Menu.Root>
    );
}
