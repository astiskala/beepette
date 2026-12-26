import { Menu } from "@base-ui/react/menu";
import { Check, ChevronsUpDown } from "lucide-react";
import type { Ref } from "react";
import type { View } from "../domain/inbox.ts";
import { useInbox } from "./data.ts";
import { useUi } from "./state.ts";
import { viewsFor } from "./views.ts";

/** Names the list on screen, and offers the others within the same network or label. */
export function ViewSwitcher({ trigger }: { trigger: Ref<HTMLButtonElement> }) {
    const { all, dir, labels } = useInbox();
    const { view, network, label, letterKeys, set } = useUi();
    const named = labels.find((l) => l.id === label);
    const items = viewsFor(all, { network, label: named?.id }, view);
    const now = items.find((v) => v.id === view)?.label ?? "";
    const where = named?.name ?? (network && dir.networks.get(network)?.name);
    return (
        <Menu.Root>
            <Menu.Trigger
                ref={trigger}
                aria-label={`Showing ${now}${where ? ` in ${where}` : ""}. Change`}
                className="-ml-1 flex h-8 max-w-full min-w-0 items-center gap-1.5 self-start rounded-lg px-2 hover:bg-hover"
            >
                <span className="truncate">
                    <span className="text-title font-semibold tracking-tight">{now}</span>
                    {where && <span className="text-sm text-soft"> in {where}</span>}
                </span>
                <ChevronsUpDown size={14} className="shrink-0 text-soft" />
            </Menu.Trigger>
            <Menu.Portal>
                <Menu.Positioner align="start" sideOffset={4} className="z-50 outline-none">
                    <Menu.Popup className="menu">
                        <Menu.RadioGroup value={view} onValueChange={(v: View) => set({ view: v })}>
                            {items.map((v) => (
                                <Menu.RadioItem key={v.id} value={v.id} closeOnClick className="pick menu-item">
                                    <v.icon size={16} className="text-soft" />
                                    <span className="flex-1">{v.label}</span>
                                    {v.count > 0 && <span className="text-xs text-soft">{v.count}</span>}
                                    {letterKeys && <kbd className="key">{v.key}</kbd>}
                                    <span className="w-4">
                                        <Menu.RadioItemIndicator>
                                            <Check size={15} />
                                        </Menu.RadioItemIndicator>
                                    </span>
                                </Menu.RadioItem>
                            ))}
                        </Menu.RadioGroup>
                    </Menu.Popup>
                </Menu.Positioner>
            </Menu.Portal>
        </Menu.Root>
    );
}
