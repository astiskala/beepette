/**
 * @file Runs the browser tests with invented chats against the built app, so the content security policy is tested too.
 */

import { defineConfig, type PlaywrightTestConfig } from "@playwright/test";
import { DEMO, demoServers } from "./tests/servers.ts";

const { CHROME_PATH, FIREFOX_PATH, WEBKIT_PATH } = process.env;
/** Names the browser to run, if one was given. */
const at = (executablePath: string | undefined) => (executablePath ? { executablePath } : {});

/**
 * A time zone where it is about midday now. The invented chats go back a few hours, and near midnight a line with the
 * day would land in the middle of them. The names have their signs the other way round: `Etc/GMT-5` is ahead of UTC.
 */
const ahead = 12 - new Date().getUTCHours();
// Firefox doesn't know `Etc/GMT+0`.
const timezoneId = ahead ? `Etc/GMT${ahead > 0 ? "-" : "+"}${Math.abs(ahead)}` : "UTC";

/** The browsers to test in. */
const projects: NonNullable<PlaywrightTestConfig["projects"]> = [
    {
        name: "chrome",
        use: {
            permissions: ["microphone"],
            launchOptions: {
                // Stands in for a microphone.
                args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
                ...(CHROME_PATH ? { executablePath: CHROME_PATH } : { channel: "chrome" }),
            },
        },
    },
    {
        name: "firefox",
        use: {
            browserName: "firefox",
            launchOptions: {
                firefoxUserPrefs: { "media.navigator.streams.fake": true, "media.navigator.permission.disabled": true },
                ...at(FIREFOX_PATH),
            },
        },
    },
    {
        // Safari's engine. Only a Mac has Safari itself.
        name: "webkit",
        use: {
            browserName: "webkit",
            launchOptions: at(WEBKIT_PATH),
            // Shows which request a page was waiting for when a test failed on GitHub, where nobody can look. Not in
            // Chrome, where a trace asks the page for its files a second time, which its security policy refuses.
            trace: process.env.CI
                ? { mode: "retain-on-failure", screenshots: false, snapshots: true, sources: false }
                : "off",
        },
    },
];

export default defineConfig({
    testDir: "tests",
    testIgnore: ["matrix/**", ...(process.env.SPEED ? [] : ["speed.spec.ts"])],
    use: {
        baseURL: DEMO,
        timezoneId,
        // What every open tab showed when a test failed on GitHub, where nobody can look.
        screenshot: process.env.CI ? "only-on-failure" : "off",
        viewport: { width: 1280, height: 800 },
    },
    projects,
    globalSetup: "./tests/setup.ts",
    webServer: demoServers(),
});
