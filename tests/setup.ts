import type { FullConfig } from "@playwright/test";
import { checkPolicy, removeBuilds } from "./servers.ts";

export default async function setup(config: FullConfig): Promise<() => void> {
    await checkPolicy(config.projects[0]?.use.baseURL ?? "");
    return removeBuilds;
}
