/** @file Brings together what the app knows about how it is doing. It asks Beeper nothing for that. */

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { healthOf, type Check } from "../domain/health.ts";
import { isVerified, type Coverage, type Status } from "../source/source.ts";
import { useSnapshot, useSource } from "./data.ts";
import { useVerification } from "./session.ts";
import { useIndexed } from "./useIndexed.ts";

/** Calls back when the browser finds or loses a network. Returns a way to stop that. */
const watchNetwork = (changed: () => void) => {
    window.addEventListener("online", changed);
    window.addEventListener("offline", changed);
    return () => {
        window.removeEventListener("online", changed);
        window.removeEventListener("offline", changed);
    };
};

/** The space that this site takes in the browser, looked up again whenever `status` changes. */
function useSpace(status: Status): StorageEstimate {
    const [space, setSpace] = useState<StorageEstimate>({});
    useEffect(() => {
        let on = true;
        void navigator.storage.estimate().then(
            (found) => on && setSpace(found),
            () => undefined,
        );
        return () => {
            on = false;
        };
    }, [status]);
    return space;
}

/** Numbers about the index name no message. */
const none = () => [];

/** How everything is doing, with the numbers behind it. */
export interface Health {
    checks: Check[];
    status: Status;
    online: boolean;
    space: StorageEstimate;
    index: Coverage | undefined;
}

/** How everything is doing now, for as long as something shows it. */
export function useHealth(): Health {
    const { searchCare } = useSource();
    const { status, changes, outbox } = useSnapshot();
    const online = useSyncExternalStore(watchNetwork, () => navigator.onLine);
    const space = useSpace(status);
    const backupLocked = useVerification() === "backup needed";
    const ask = useCallback(() => searchCare.coverage(), [searchCare]);
    const { answer: index } = useIndexed({ ask, about: "coverage", entriesIn: none, failed: "" });
    const checks = useMemo(() => {
        const { usage, quota } = space;
        return healthOf({
            connection: {
                kind: status.kind,
                syncing: !!status.syncing,
                stuck: !!status.stuck,
                ended: changes === "ended",
                online,
            },
            verified: isVerified(changes),
            backupLocked,
            storage: { failing: !!status.trouble, used: usage !== undefined && quota ? usage / quota : undefined },
            index,
            unsent: outbox?.map((u) => u.stage) ?? [],
        });
    }, [status, changes, backupLocked, online, space, index, outbox]);
    return { checks, status, online, space, index };
}
