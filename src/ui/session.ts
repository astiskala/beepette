import { createContext } from "react";
import type { Session } from "../source/source.ts";

/** Undefined in the demo, which has nothing to sign out of. */
export const SessionContext = createContext<Session | undefined>(undefined);
