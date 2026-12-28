/** @file The session of a signed-in account, for the parts of the page that need it. */

import { createContext, useCallback, useContext, useSyncExternalStore } from "react";
import type { Session, Verification } from "../source/source.ts";

/**
 * Holds the session, for the settings that sign out and lock. Undefined in the demo, which has nothing to sign out of.
 */
export const SessionContext = createContext<Session | undefined>(undefined);

/** Does nothing, for a page without a session to follow. */
const nothing = () => undefined;

/** Whether this browser is verified and can read older messages. Undefined in the demo. */
export function useVerification(): Verification | undefined {
    const session = useContext(SessionContext);
    return useSyncExternalStore(
        useCallback((l: () => void) => session?.subscribe(l) ?? nothing, [session]),
        () => {
            const stage = session?.stage();
            return stage?.kind === "open" ? stage.verification : undefined;
        },
    );
}
