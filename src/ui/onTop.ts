import { createContext, type RefObject } from "react";

/**
 * The dialog that something is drawn in. The browser lets nobody use what is outside an open dialog, so menus have to
 * open inside it.
 */
export const OnTop = createContext<RefObject<HTMLElement | null> | undefined>(undefined);
