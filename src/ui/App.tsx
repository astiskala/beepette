import { useContext, useEffect } from "react";
import { threadId } from "../domain/threads.ts";
import type { Source } from "../source/source.ts";
import { useArchiveOnReply } from "./archiveOnReply.ts";
import { useBack, useBackButton } from "./back.ts";
import { ChatList } from "./ChatList.tsx";
import { Conversation } from "./Conversation.tsx";
import {
    InboxContext,
    ListContext,
    useBuildList,
    SourceContext,
    useBuildInbox,
    useInbox,
    useList,
    useSnapshot,
    useSource,
} from "./data.ts";
import { Details } from "./Details.tsx";
import { useDraftsFollow } from "./draftMoves.ts";
import { FirstLoad } from "./FirstLoad.tsx";
import { monitorUsage } from "./health.ts";
import { MOD, useShortcuts } from "./keys.ts";
import { fitsBeside, useLayout } from "./layout.ts";
import { Overlays } from "./Overlays.tsx";
import { Rail } from "./Rail.tsx";
import { SessionContext } from "./session.ts";
import { useUi, useParts, useSharing } from "./state.ts";
import { ThreadPanel } from "./ThreadPanel.tsx";
import { backWithin, goBack, useBrowserHistory, useHasBefore } from "./trail.ts";
import { useActivityFeed } from "./useActivity.ts";
import { useAlerts } from "./useAlerts.ts";

/** Ignores files dropped where nothing takes them. The browser would open them in place of Beepette. */
function useNoStrayDrop(): void {
    useEffect(() => {
        const refuse = (e: DragEvent) => {
            if (e.defaultPrevented || !e.dataTransfer?.types.includes("Files")) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "none";
        };
        window.addEventListener("dragover", refuse);
        window.addEventListener("drop", refuse);
        return () => {
            window.removeEventListener("dragover", refuse);
            window.removeEventListener("drop", refuse);
        };
    }, []);
}

/** The signed-in app: the rail, the list, the open chat, and whatever lies on top of them. */
function Shell() {
    return (
        <ListContext value={useBuildList()}>
            <Panels />
        </ListContext>
    );
}

/** The parts of the screen that act on the same list. */
function Panels() {
    const source = useSource();
    const inbox = useInbox();
    const { first } = useSnapshot();
    const { order } = useList();
    const { selected, details, thread, set } = useParts("selected", "details", "thread", "set");
    const { split } = useLayout();
    useEffect(() => {
        // Left open the last time, they would cover the first chat that is opened.
        if (!fitsBeside()) useUi.setState({ details: false });
    }, []);
    useShortcuts(source, inbox, order);
    useAlerts(inbox);
    useActivityFeed();
    useArchiveOnReply(inbox, order);
    useDraftsFollow(inbox.all);
    useNoStrayDrop();
    const c = selected ? inbox.byId.get(selected) : undefined;
    useBackButton();
    // Someone who came from another chat, or from further down in this one, goes back there first.
    const before = useHasBefore(inbox);
    useBack(
        !!c && (!split || before),
        () => (split ? goBack(inbox) : backWithin(inbox)) || set({ selected: undefined }),
        true,
    );
    useBrowserHistory(inbox);
    return (
        <div className="flex h-full">
            <div className={`${c ? "hidden md:flex" : "flex flex-1 md:flex-none"} min-w-0 phone:flex-col-reverse`}>
                <Rail />
                <ChatList />
            </div>
            <div className={`${c ? "flex" : "hidden md:flex"} relative min-w-0 flex-1`}>
                {c ? (
                    <>
                        <Conversation c={c} />
                        {thread && c.chats.some((x) => x.id === thread.chatId) ? (
                            <ThreadPanel key={threadId(thread.chatId, thread.root)} c={c} thread={thread} />
                        ) : (
                            details && <Details c={c} />
                        )}
                    </>
                ) : (
                    <main className="grid flex-1 place-items-center bg-page p-8 text-center text-soft">
                        {first ? (
                            <FirstLoad />
                        ) : (
                            <p>
                                Pick a chat
                                <span className="touch:hidden">
                                    , or press <kbd className="key">{MOD}</kbd> <kbd className="key">K</kbd> to find one
                                </span>
                                .
                            </p>
                        )}
                    </main>
                )}
            </div>
            <Overlays />
        </div>
    );
}

/** Works out the conversations once, for everything below it. */
function WithInbox() {
    return (
        <InboxContext value={useBuildInbox()}>
            <Shell />
        </InboxContext>
    );
}

/** The whole app for one source, whether that is a real account or the demo. */
export function App({ source }: { source: Source }) {
    const session = useContext(SessionContext);
    const sharing = useSharing();
    useEffect(() => (session && sharing ? monitorUsage() : undefined), [session, sharing]);
    return (
        <SourceContext value={source}>
            <WithInbox />
        </SourceContext>
    );
}
