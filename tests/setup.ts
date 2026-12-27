import type { FullConfig } from "@playwright/test";
import { checkPolicy, removeBuilds } from "./servers.ts";

/** Checks the build before any browser test, and gives Playwright what cleans up after the last. */
export default async function setup(config: FullConfig): Promise<() => void> {
    await checkPolicy(config.projects[0]?.use.baseURL ?? "");
    return removeBuilds;
}
