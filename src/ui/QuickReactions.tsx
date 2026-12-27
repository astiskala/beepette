/** @file Reactions by touch, where there are no buttons beside a message. */

import { Menu } from "@base-ui/react/menu";
import { Plus } from "lucide-react";
import { bare, QUICK, toned } from "../domain/emoji.ts";
import type { Message } from "../domain/types.ts";
import { useSnapshot, useSource } from "./data.ts";
import { EmojiPicker } from "./Emoji.tsx";
import { react } from "./messageTools.ts";
import { Modal } from "./Modal.tsx";
import { useUi } from "./state.ts";

/** What a message's network accepts as a reaction. Nothing means anything goes. */
const useAccepted = (m: Message) => useSnapshot().chats.find((c) => c.id === m.chatId)?.capabilities.reactions;

/** The usual reactions at the top of a message's menu, with a way to all the others. */
export function QuickReactions({ m }: { m: Message }) {
    const source = useSource();
    const only = useAccepted(m);
    const tone = useUi((s) => s.skinTone);
    const quick = QUICK.map((k) => (!only || only.includes(toned(k, tone)) ? toned(k, tone) : k));
    return (
        <Menu.Group aria-label="React" className="mb-1 flex border-b border-line pb-1">
            {quick
                .filter((k) => !only || only.includes(k))
                .map((k) => {
                    const mine = m.reactions?.find((r) => r.mine && bare(r.key) === bare(k));
                    return (
                        <Menu.Item
                            key={k}
                            aria-label={mine ? `Take back ${k}` : `React with ${k}`}
                            className={`grid h-12 min-w-0 flex-1 place-items-center rounded-lg text-2xl outline-none select-none data-highlighted:bg-hover ${mine ? "bg-tint" : ""}`}
                            onClick={() => react(source, m, mine?.key ?? k, !mine)}
                        >
                            {k}
                        </Menu.Item>
                    );
                })}
            <Menu.Item
                aria-label="More reactions"
                className="grid h-12 min-w-0 flex-1 place-items-center rounded-lg text-soft outline-none select-none data-highlighted:bg-hover"
                onClick={() => useUi.setState({ reacting: m })}
            >
                <Plus size={22} />
            </Menu.Item>
        </Menu.Group>
    );
}

/** All the reactions there are, for the message whose menu asked for more. */
export function ReactDialog({ m }: { m: Message }) {
    const source = useSource();
    const only = useAccepted(m);
    const close = () => useUi.setState({ reacting: undefined });
    return (
        <Modal
            label="Choose a reaction"
            onClose={close}
            className="my-auto phone:mb-0! phone:w-full phone:max-w-none! phone:rounded-b-none! phone:pb-[env(safe-area-inset-bottom)]"
        >
            <EmojiPicker
                only={only}
                onPick={(k) => {
                    react(source, m, k, true);
                    close();
                }}
            />
        </Modal>
    );
}
