import { Menu } from "@base-ui/react/menu";
import { Check, ChevronDown } from "lucide-react";
import { useRef } from "react";
import { networkIdOf, type Conversation as Convo } from "../domain/inbox.ts";
import { blockedReason } from "../domain/route.ts";
import type { Chat } from "../domain/types.ts";
import { NetworkBadge } from "./bits.tsx";
import { membersOf, routeName, useInbox } from "./data.ts";
import { useUi } from "./state.ts";

/** The badge of the network that a chat is on. */
export const PlaceBadge = ({ chat }: { chat: Chat }) => {
    const { dir } = useInbox();
    return <NetworkBadge network={dir.networks.get(networkIdOf(chat, dir.accounts) ?? "")} size={16} />;
};

/** Shows which network of a merged chat a message goes to, and lets the person pick another. */
export function RoutePicker({ c, target }: { c: Convo; target: Chat | undefined }) {
    const { dir } = useInbox();
    const preferred = useUi((s) => s.preferred[c.id]);
    const label = target ? routeName(target, c, dir) : "Choose a network";
    const picked = useRef(false);
    // Whoever picks a network goes on writing. Back on the button, the next Enter would open the choice again.
    const focusNext = () => (picked.current ? document.getElementById("composer") : true);
    return (
        <Menu.Root onOpenChange={(on) => on && (picked.current = false)}>
            <Menu.Trigger
                id="route"
                aria-label={target ? `Send on ${label}. Change` : "Choose a network to send on"}
                title={label}
                className={`flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-md bg-page border border-line px-2 text-sm font-medium hover:border-edge aria-expanded:border-accent ${target ? "" : "border-danger! text-danger"}`}
            >
                {target && <PlaceBadge chat={target} />}
                <span className="truncate">{label}</span>
                <ChevronDown size={14} className="shrink-0" />
            </Menu.Trigger>
            <Menu.Portal>
                <Menu.Positioner side="top" align="start" sideOffset={6} className="z-50 outline-none">
                    <Menu.Popup className="menu" finalFocus={focusNext}>
                        <Menu.RadioGroup
                            value={target?.id ?? ""}
                            onValueChange={(v: string) =>
                                useUi.setState((s) => ({ routes: { ...s.routes, [c.id]: v } }))
                            }
                        >
                            {membersOf(c, dir).map((x) => (
                                <Menu.RadioItem
                                    key={x.id}
                                    value={x.id}
                                    disabled={!!blockedReason(x)}
                                    closeOnClick
                                    onClick={() => (picked.current = true)}
                                    className="pick menu-item data-disabled:opacity-60"
                                >
                                    <PlaceBadge chat={x} />
                                    <span className="flex-1">{routeName(x, c, dir)}</span>
                                    {x.id === preferred && <span className="text-xs text-soft">Default</span>}
                                    <Menu.RadioItemIndicator>
                                        <Check size={15} />
                                    </Menu.RadioItemIndicator>
                                </Menu.RadioItem>
                            ))}
                        </Menu.RadioGroup>
                    </Menu.Popup>
                </Menu.Positioner>
            </Menu.Portal>
        </Menu.Root>
    );
}
