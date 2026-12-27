import { createContext } from "react";
import type { Session } from "../source/source.ts";

/**
 * Holds the session, for the settings that sign out and lock. Undefined in the demo, which has nothing to sign out of.
 */
export const SessionContext = createContext<Session | undefined>(undefined);
