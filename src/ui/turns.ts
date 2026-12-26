import { limitAsync } from "es-toolkit/promise";

/** Runs tasks a few at a time, in the order they were asked for. */
export const turns = (atOnce: number): (<T>(run: () => Promise<T>) => Promise<T>) =>
    limitAsync(<T>(run: () => Promise<T>) => run(), atOnce);
