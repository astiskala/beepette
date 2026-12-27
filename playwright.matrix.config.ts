/**
 * @file Runs the built app against a real Matrix server on this machine. The first run installs Synapse, which takes a
 * minute.
 */

import { defineConfig } from "@playwright/test";
import base from "./playwright.config.ts";
import { APP, LANES, matrixServers } from "./tests/servers.ts";

export default defineConfig({
    ...base,
    testIgnore: [],
    testMatch: "matrix/*.spec.ts",
    // The files run side by side, each with its own app and accounts.
    workers: LANES,
    timeout: 90_000,
    expect: { timeout: 10_000 },
    use: { ...base.use, actionTimeout: 10_000, baseURL: APP },
    webServer: matrixServers(),
});
