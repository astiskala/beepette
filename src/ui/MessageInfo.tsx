import { KeyRound } from "lucide-react";
import { useContext } from "react";
import { bodyText } from "../domain/preview.ts";
import { isBad } from "../domain/standing.ts";
import type { Message } from "../domain/types.ts";
import { goTo as goToMessage } from "./actions.ts";
import { NetworkBadge } from "./bits.tsx";
import { accountName, useInbox, useSource } from "./data.ts";
import { DialogHead, Modal } from "./Modal.tsx";
import { SessionContext } from "./session.ts";
import { showTroubleshooting } from "./notice.ts";
import { useUi } from "./state.ts";
import { UnsentButtons } from "./UnsentButtons.tsx";
import { STANDING_ICONS, shownAs, useCurrent, useExplained } from "./useStanding.ts";

/** The most names to show in a list. A group can have thousands of members. */
const MOST = 500;

/** A titled list of names, such as who has read a message. */
function Names({ title, list }: { title: string; list: string[] }) {
    return (
        <>
            <h3 className="mt-4 font-medium">
                {title} <span className="font-normal text-soft">{list.length}</span>
            </h3>
            <ul aria-label={title} className="mt-1 space-y-1 text-sm">
                {list.slice(0, MOST).map((name, i) => (
                    // Two people can share a name.
                    <li key={`${name} ${i}`} className="wrap-anywhere">
                        {name}
                    </li>
                ))}
            </ul>
            {list.length > MOST && <p className="mt-1 text-xs text-soft">and {list.length - MOST} more</p>}
        </>
    );
}

/** How a message stands or why it can't be shown, and what the person can do about it. */
function Standing({ m, close }: { m: Message; close: () => void }) {
    const session = useContext(SessionContext);
    const source = useSource();
    const { dir } = useInbox();
    const { explained, standing, accountId, earlier } = useExplained(m);
    // That it was read says more than that it arrived.
    if (!explained || (m.seen?.length && !isBad(standing))) return null;
    const { label, says, note, steps } = explained;
    const network = dir.networks.get(dir.accounts.get(accountId)?.networkId ?? "");
    const otherwise = m.body.kind === "locked" ? KeyRound : undefined;
    const Icon = standing ? STANDING_ICONS[standing] : otherwise;
    return (
        <div className="mt-4 text-sm">
            {/* Read out again when it changes while this is open. */}
            <div role="status">
                <h3 className={`flex items-center gap-1.5 font-medium ${isBad(standing) ? "text-danger" : "text-ink"}`}>
                    {Icon && <Icon size={15} className="shrink-0" />} {label}
                </h3>
                <p className="mt-0.5 wrap-anywhere">{says}</p>
                {note && <p className="mt-1 text-soft">{note}</p>}
            </div>
            {standing && network && (
                <p className="mt-2 flex items-center gap-1.5 text-soft">
                    <NetworkBadge network={network} size={14} /> {accountName(accountId, dir)}
                </p>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-2 empty:hidden">
                {earlier && steps.includes("earlier") && (
                    <button
                        type="button"
                        className="side-btn"
                        onClick={() => {
                            close();
                            goToMessage({ chatId: earlier.chatId, id: shownAs(source, earlier).id });
                        }}
                    >
                        Go to the earlier message
                    </button>
                )}
                {session && steps.includes("verify") && (
                    <button
                        type="button"
                        className="side-btn"
                        onClick={() => {
                            close();
                            useUi.getState().set({ dialog: "verify" });
                        }}
                    >
                        Verify this browser
                    </button>
                )}
                {steps.includes("health") && (
                    <button
                        type="button"
                        className="side-btn"
                        onClick={() => {
                            close();
                            showTroubleshooting();
                        }}
                    >
                        Troubleshooting
                    </button>
                )}
                {m.queuedId !== undefined && <UnsentButtons m={m} id={m.queuedId} onDrop={close} />}
            </div>
        </div>
    );
}

/** A dialog about one message: how it stands, who has read it and who reacted to it. It follows what happens to it. */
export function MessageInfo({ of }: { of: Message }) {
    const m = useCurrent(of);
    const close = () => useUi.setState({ about: undefined });
    const reactions = m?.reactions?.flatMap((r) => (r.by ?? []).map((name) => `${r.label} ${name}`)) ?? [];
    return (
        <Modal label="About this message" onClose={close} className="my-auto w-[min(24rem,calc(100vw-2rem))]">
            <div className="flex max-h-[calc(100dvh-2rem)] flex-col">
                <DialogHead title="About this message" onClose={close} />
                <div className="dialog-body">
                    {m ? (
                        <>
                            {m.body.kind !== "deleted" && m.body.kind !== "locked" && (
                                <p className="mt-4 line-clamp-3 border-l-2 border-line pl-2.5 text-sm">
                                    {bodyText(m.body)}
                                </p>
                            )}
                            <Standing m={m} close={close} />
                            {!!m.seen?.length && <Names title="Seen by" list={m.seen} />}
                            {reactions.length > 0 && <Names title="Reactions" list={reactions} />}
                        </>
                    ) : (
                        <p role="status" className="mt-4 text-sm">
                            {of.queuedId === undefined
                                ? "This message is no longer loaded."
                                : "It has left this browser. The chat shows how far it got."}
                        </p>
                    )}
                </div>
            </div>
        </Modal>
    );
}
