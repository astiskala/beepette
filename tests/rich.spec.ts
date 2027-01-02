import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { command, isNoise } from "./browsers.ts";

const open = async (page: Page, id: string) => page.locator(`[data-chat="${id}"]`).click();
const log = (page: Page) => page.getByRole("log");
const bubble = (page: Page, text: string | RegExp) => log(page).locator("[data-msg]").filter({ hasText: text });
const box = (page: Page) => page.getByRole("textbox", { name: /^Message / });
const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR42mP8z8Dwn4GBgYEJRIIBACgOAwEOyVbyAAAAAElFTkSuQmCC",
    "base64",
);

let problems: string[];
test.beforeEach(async ({ page }) => {
    problems = [];
    page.on("console", (m) => m.type() === "error" && !isNoise(m.text()) && problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(e.message));
    await page.goto("/?demo");
});
test.afterEach(() => expect(problems).toEqual([]));

test("allows only the Cloudflare beacon when the host opts in", async ({ page }) => {
    const policy = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
    const scripts = policy?.split("; ").find((directive) => directive.startsWith("script-src "));
    const beacon = "https://static.cloudflareinsights.com/beacon.min.js";
    expect(scripts?.split(" ")).toEqual([
        "script-src",
        "'self'",
        "'wasm-unsafe-eval'",
        ...(process.env.BEEPETTE_CLOUDFLARE_ANALYTICS === "1" ? [beacon, `${beacon}/`] : []),
    ]);
});

test("allows only the listed origins for Beeper media redirects and GIF search", async ({ page }) => {
    const policy = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
    const connect = policy?.split("; ").find((directive) => directive.startsWith("connect-src "));
    expect(connect?.split(" ")).toEqual([
        "connect-src",
        "'self'",
        "https://matrix.beeper.com",
        "https://*.63a13c95efabf27036cee0f37386b781.r2.cloudflarestorage.com",
        "https://s3.eu-central-1.wasabisys.com",
        "https://*.media.beeper.com",
        "https://api.klipy.com",
        "https://static.klipy.com",
        "https://static1.klipy.com",
        "https://static2.klipy.com",
    ]);
});

test("turns typed markers into formatting, only where the network supports it", async ({ page }) => {
    await open(page, "studio");
    await box(page).fill("**Crates** and `tape`\n- one\n- two");
    await box(page).press("Control+Enter");
    const sent = bubble(page, "Crates and tape");
    await expect(sent.locator("strong")).toHaveText("Crates");
    await expect(sent.locator("code")).toHaveText("tape");
    await expect(sent.locator("li")).toHaveText(["one", "two"]);

    await open(page, "daniela");
    await box(page).fill("**Noon**");
    await box(page).press("Control+Enter");
    await expect(bubble(page, "**Noon**")).toBeVisible();

    await open(page, "studio");
    await box(page).fill("so bold");
    await box(page).selectText();
    await box(page).press("Control+b");
    await expect(box(page)).toHaveValue("**so bold**");
});

test("reacts, joins a reaction and takes it back", async ({ page }) => {
    await open(page, "family");
    const soup = bubble(page, "I can do it, but it'll be soup");
    const heart = soup.getByRole("button", { name: /^❤️/ });
    await heart.click();
    await expect(heart).toHaveAttribute("aria-pressed", "true");
    await expect(heart).toHaveText("❤️ 3");
    await heart.click();
    await expect(heart).toHaveText("❤️ 2");

    await soup.hover();
    await soup.getByRole("button", { name: /^React to/ }).click();
    await page.getByLabel("Find an emoji").fill("carrot");
    await page.getByRole("button", { name: "carrot" }).click();
    await expect(soup.getByRole("button", { name: /^🥕/ })).toBeVisible();
    await expect(page.getByLabel("Find an emoji")).toHaveCount(0);

    // This network takes three reactions, and nothing else is offered.
    await open(page, "daniela");
    const bell = bubble(page, "Ring the side bell");
    await bell.hover();
    await bell.getByRole("button", { name: /^React to/ }).click();
    await expect(page.getByRole("button", { name: /^React with/ })).toHaveCount(3);
});

test("edits from the keyboard, and keeps the draft", async ({ page }) => {
    await open(page, "chidi");
    await box(page).press("ArrowUp");
    await expect(box(page)).toHaveValue("I'll be there. Save me a seat");
    await box(page).fill("I'll be there. Save me **two** seats");
    await box(page).press("Control+Enter");
    const edited = bubble(page, "Save me two seats");
    await expect(edited.locator("strong")).toHaveText("two");
    await expect(edited).toContainText("Edited");
    await expect(box(page)).toHaveValue("");

    await box(page).fill("half a thought");
    await edited.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Edit" }).click();
    await expect(box(page)).toHaveValue("I'll be there. Save me **two** seats");
    await box(page).press("Escape");
    await expect(box(page)).toHaveValue("half a thought");
});

test("offers a message's tools when the pointer moves over it, even if the browser never said it entered", async ({
    page,
}) => {
    await open(page, "daniela");
    const last = log(page).locator("[data-msg]").last();
    const tools = last.getByRole("button", { name: /^React to/ });
    await expect(tools).toHaveCount(0);
    await last.dispatchEvent("pointermove", { bubbles: true });
    await expect(tools).toBeVisible();
});

test("a letter key does nothing to the chat behind a question", async ({ page }) => {
    await open(page, "chidi");
    const mine = bubble(page, "Save me a seat");
    await mine.hover();
    await mine.getByRole("button", { name: /^More for/ }).click();
    await page.getByRole("menuitem", { name: "Delete for everyone" }).click();
    const ask = page.getByRole("dialog", { name: "Delete message" });
    await expect(ask).toBeVisible();
    await page.keyboard.press("e");
    await command(page, "k");
    await expect(ask).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(1);
    await expect(page.getByRole("status").filter({ hasText: "Archived" })).toHaveCount(0);
});

test("asks before deleting for everyone", async ({ page }) => {
    await open(page, "chidi");
    const mine = bubble(page, "Save me a seat");
    await mine.hover();
    await mine.getByRole("button", { name: /^More for/ }).click();
    await page.getByRole("menuitem", { name: "Delete for everyone" }).click();
    const ask = page.getByRole("dialog", { name: "Delete message" });
    await expect(ask).toContainText("asks Telegram to delete it");
    await ask.getByRole("button", { name: "Cancel" }).click();
    await expect(mine).toBeVisible();
    await mine.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Delete for everyone" }).click();
    await ask.getByRole("button", { name: "Delete" }).click();
    await expect(mine).toHaveCount(0);
    // Someone else's message can't be deleted.
    await bubble(page, "Match starts at 8").click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: "Copy text" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Delete for everyone" })).toHaveCount(0);
});

test("moves between messages with the arrow keys", async ({ page }) => {
    await open(page, "studio");
    await log(page).focus();
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await expect(bubble(page, "Do we need boxes or crates?")).toBeFocused();
    await page.keyboard.press("r");
    await expect(page.getByRole("button", { name: "Cancel reply" })).toBeVisible();
    await expect(box(page)).toBeFocused();
    await expect(box(page)).toHaveValue("");
});

test("shows photos and plays voice messages", async ({ page }) => {
    await open(page, "merged-nadia");
    const photo = log(page).getByRole("button", { name: "Open photo cabin.jpg" });
    await expect(photo.locator("img")).toBeVisible();
    await photo.click();
    await expect(page.getByRole("dialog", { name: "Photo cabin.jpg" }).locator("img")).toBeVisible();
    await page.keyboard.press("Escape");
    const saving = page.waitForEvent("download");
    await log(page).getByRole("button", { name: "Save cabin-booking.pdf" }).click();
    expect((await saving).suggestedFilename()).toBe("cabin-booking.pdf");

    await open(page, "family");
    await log(page).getByRole("button", { name: "Play voice message" }).click();
    await expect(log(page).getByRole("button", { name: "Pause voice message" })).toBeVisible();
});

test("attaches by picker, paste and drop, with one caption", async ({ page }) => {
    await open(page, "studio");
    await page.getByLabel("Files to attach").setInputFiles([
        { name: "plan.png", mimeType: "image/png", buffer: png },
        { name: "list.txt", mimeType: "text/plain", buffer: Buffer.from("boxes") },
    ]);
    const tray = page.getByRole("list", { name: "Attached files" });
    await expect(tray.getByRole("listitem")).toHaveCount(2);
    const give = (event: "paste" | "drop", name: string) =>
        box(page).evaluate(
            (el, [event, name]) => {
                const data = new DataTransfer();
                data.items.add(new File(["x"], name, { type: "text/plain" }));
                const init = { bubbles: true, cancelable: true };
                const made =
                    event === "paste"
                        ? new ClipboardEvent(event, init)
                        : new DragEvent(event, { ...init, dataTransfer: data });
                // Firefox leaves files out of a paste made by a script.
                if (event === "paste") Object.defineProperty(made, "clipboardData", { value: data });
                el.dispatchEvent(made);
            },
            [event, name] as const,
        );
    await give("paste", "pasted.txt");
    await give("drop", "dropped.txt");
    await expect(tray.getByRole("listitem")).toHaveCount(4);
    await tray.getByRole("button", { name: "Remove pasted.txt" }).click();
    await box(page).fill("The *new* plan");
    await box(page).press("Control+Enter");
    await expect(tray).toHaveCount(0);
    await expect(bubble(page, "The new plan").getByRole("button", { name: "Open photo plan.png" })).toBeVisible();
    await expect(log(page).getByRole("button", { name: "Save list.txt" })).toBeVisible();
    await expect(log(page).getByRole("button", { name: "Save dropped.txt" })).toBeVisible();
});

test("says why a file can't go to a network", async ({ page }) => {
    await open(page, "daniela");
    const files = page.getByLabel("Files to attach");
    await files.setInputFiles({ name: "list.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
    await expect(page.getByText("Google Messages doesn't accept this type of file.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Send", exact: true })).toBeDisabled();
    await page.getByRole("button", { name: "Remove list.txt" }).click();
    // No captions here, so the words follow as their own message.
    await files.setInputFiles({ name: "door.png", mimeType: "image/png", buffer: png });
    // Enter sends nothing while a file is still being read.
    await expect(page.getByRole("button", { name: "Remove door.png" })).toBeVisible();
    await box(page).fill("This door?");
    await box(page).press("Control+Enter");
    await expect(bubble(page, "This door?")).toBeVisible();
    await expect(bubble(page, "This door?").getByRole("button", { name: /photo/ })).toHaveCount(0);
    await expect(log(page).getByRole("button", { name: "Open photo door.png" })).toBeVisible();

    await open(page, "kavya");
    await expect(page.getByRole("button", { name: "Attach files" })).toBeDisabled();
});

test("records a voice message to listen to before sending", async ({ page, browserName }) => {
    test.skip(browserName === "webkit", "Playwright has no stand-in for a microphone here");
    await open(page, "studio");
    const before = await page.evaluate(() => Date.now());
    await page.getByRole("button", { name: "Record a voice message" }).click();
    await expect(page.getByText("Recording 0:01")).toBeVisible();
    expect((await page.evaluate(() => Date.now())) - before).toBeGreaterThanOrEqual(1000);
    await page.getByRole("button", { name: "Stop recording" }).click();
    const tray = page.getByRole("list", { name: "Attached files" });
    await expect(tray.getByRole("button", { name: "Play voice message" })).toBeVisible();
    // It lasts a second, which is too short to be sure to see the button change on a slow computer.
    await page.evaluate(() => {
        const heard = (e: Event) => {
            const why = e.target instanceof HTMLMediaElement && e.target.error;
            const what = why ? `${e.type} ${why.code} ${why.message}` : e.type;
            document.body.dataset.heard = `${document.body.dataset.heard ?? ""} ${what}`;
        };
        for (const type of ["playing", "ended", "error"]) document.addEventListener(type, heard, true);
    });
    await tray.getByRole("button", { name: "Play voice message" }).click();
    const heard = page.locator("body");
    await expect(heard).toHaveAttribute("data-heard", /ended/, { timeout: 15_000 });
    // Firefox says this on a computer without sound, such as GitHub's, and still plays the recording to its end.
    const silent = "3 OnMediaSinkAudioError";
    expect([" playing ended", ` playing error ${silent} ended ${silent}`]).toContain(
        await heard.getAttribute("data-heard"),
    );
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(log(page).getByRole("button", { name: "Play voice message" })).toBeVisible();
});

for (const scheme of ["light", "dark"] as const) {
    test(`no accessibility violations with media and tools open, ${scheme}`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await open(page, "merged-nadia");
        await expect(log(page).getByRole("button", { name: "Open photo cabin.jpg" }).locator("img")).toBeVisible();
        await page.getByLabel("Files to attach").setInputFiles({ name: "a.png", mimeType: "image/png", buffer: png });
        const porch = bubble(page, /^That porch/);
        await porch.hover();
        await porch.getByRole("button", { name: /^React to/ }).click();
        await expect(page.getByRole("button", { name: "React with 👍" })).toBeVisible();
        // The menu library adds these for Safari's screen reader, and they only pass the focus on.
        const { violations } = await new AxeBuilder({ page }).exclude("[data-base-ui-focus-guard]").analyze();
        expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
    });
}

test("warns when a file may keep the place it was taken", async ({ page }) => {
    await open(page, "studio");
    // A video whose movie box is packed, which the app doesn't open.
    const video = Buffer.from("\0\0\0\x0cftypqt  \0\0\0\x10moov\0\0\0\x08cmov", "latin1");
    await page.getByLabel("Files to attach").setInputFiles([
        { name: "walk.mov", mimeType: "video/quicktime", buffer: video },
        { name: "plan.png", mimeType: "image/png", buffer: png },
    ]);
    const items = page.getByRole("list", { name: "Attached files" }).getByRole("listitem");
    // The app waits up to ten seconds for a video that the browser may not be able to read.
    await expect(items.filter({ hasText: "walk.mov" })).toContainText("may say where it was taken", {
        timeout: 15_000,
    });
    await expect(items.filter({ hasText: "plan.png" })).not.toContainText("taken");
});

test("stays with the newest message when the composer grows during a scroll, until the person scrolls up", async ({
    page,
}) => {
    await open(page, "studio");
    // Each of these sizes is rounded by itself, so the end can read as one pixel away.
    const fromEnd = () =>
        log(page).evaluate((el) => Math.abs(Math.round(el.scrollHeight - el.scrollTop - el.clientHeight)));
    await expect.poll(fromEnd).toBeLessThanOrEqual(1);
    const late = (height: string) =>
        log(page).evaluate((el, height) => {
            el.style.maxHeight = height;
            // Browsers report a scroll late, and the space may have changed by then.
            el.dispatchEvent(new Event("scroll"));
        }, height);
    await late("250px");
    await expect.poll(fromEnd).toBeLessThanOrEqual(1);
    await log(page).evaluate((el) => {
        el.style.maxHeight = "";
        // More room moves the scroll position up by itself, and only then does a message arrive.
        el.getBoundingClientRect();
        el.style.maxHeight = "220px";
        el.dispatchEvent(new Event("scroll"));
    });
    await expect.poll(fromEnd).toBeLessThanOrEqual(1);
    await log(page).evaluate((el) => el.scrollBy(0, -200));
    await page.waitForTimeout(200);
    await late("180px");
    await page.waitForTimeout(200);
    expect(await fromEnd()).toBeGreaterThan(150);
});

test("goes to a message the person sends, even from further up", async ({ page }) => {
    await open(page, "studio");
    await log(page).evaluate((el) => el.scrollBy(0, -400));
    await page.waitForTimeout(200);
    await box(page).fill("Down here");
    await box(page).press("Control+Enter");
    await expect(bubble(page, "Down here")).toBeInViewport();
    await expect
        .poll(() => log(page).evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight)))
        .toBeLessThan(2);
});

/** Control the final event independently of the microphone and the system audio device. */
async function delayedRecorder(page: Page) {
    await page.evaluate(() => {
        Object.defineProperty(navigator, "mediaDevices", {
            value: { getUserMedia: () => Promise.resolve(new MediaStream()) },
        });
        Object.defineProperty(window, "MediaRecorder", {
            value: function () {
                const recorder = new EventTarget();
                return Object.assign(recorder, {
                    state: "recording",
                    start() {
                        window.addEventListener("interrupted", () => recorder.dispatchEvent(new Event("error")), {
                            once: true,
                        });
                    },
                    stop() {
                        window.addEventListener("finish", () => recorder.dispatchEvent(new Event("stop")), {
                            once: true,
                        });
                    },
                });
            },
        });
    });
}

test("picking a network leads back to the message, and closing the choice doesn't", async ({ page }) => {
    await open(page, "merged-nadia");
    await box(page).fill("Half a");
    await page.locator("#route").click();
    await page.getByRole("menuitemradio", { name: "Signal" }).click();
    await expect(box(page)).toBeFocused();
    await page.keyboard.type(" thought");
    await expect(box(page)).toHaveValue("Half a thought");
    await page.locator("#route").click();
    await expect(page.getByRole("menu")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#route")).toBeFocused();
});

test("a recording keeps the draft and its network until it is discarded", async ({ page }) => {
    await delayedRecorder(page);
    await open(page, "merged-nadia");
    const send = page.getByRole("button", { name: "Send", exact: true });
    await box(page).fill("After the recording");
    await page.getByRole("button", { name: "Record a voice message" }).click();
    await expect(page.getByRole("button", { name: "Stop recording" })).toBeVisible();
    await box(page).press("Control+Enter");
    await expect(box(page)).toHaveValue("After the recording");
    await expect(send).toBeDisabled();
    await expect(page.locator("#route")).toHaveCount(0);
    await page.getByRole("button", { name: "Discard recording" }).click();
    await expect(send).toBeEnabled();
    await expect(page.locator("#route")).toBeVisible();
    await expect(box(page)).toHaveValue("After the recording");
});

test("cancelling a pending microphone request releases a late grant", async ({ page }) => {
    await open(page, "studio");
    await page.evaluate(() => {
        const track = {
            stop: () => {
                document.body.dataset.released = "yes";
            },
        };
        const getUserMedia = () =>
            new Promise((resolve) => {
                window.addEventListener("grant", () => resolve({ getTracks: () => [track] }), { once: true });
            });
        Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia } });
        // Safari's engine on Linux has none, and nothing gets as far as using it here.
        Object.defineProperty(window, "MediaRecorder", { value: EventTarget });
    });
    await box(page).fill("Still here");
    await page.getByRole("button", { name: "Record a voice message" }).click();
    await expect(page.getByText("Waiting for the microphone")).toBeVisible();
    await page.getByRole("button", { name: "Cancel microphone request" }).click();
    await page.evaluate(() => window.dispatchEvent(new Event("grant")));
    await expect(page.locator("body")).toHaveAttribute("data-released", "yes");
    await expect(box(page)).toHaveValue("Still here");
    await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled();
    await expect(page.getByRole("button", { name: "Stop recording" })).toHaveCount(0);
});

test("a delayed empty recording keeps the draft until the browser finishes", async ({ page }) => {
    await delayedRecorder(page);
    await open(page, "studio");
    await box(page).fill("Still writing");
    await page.getByRole("button", { name: "Record a voice message" }).click();
    await page.getByRole("button", { name: "Stop recording" }).click();
    await expect(page.getByText("Preparing voice message")).toBeVisible();
    await open(page, "family");
    await box(page).fill("Another conversation");
    await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled();
    await open(page, "studio");
    await expect(page.getByText("Preparing voice message")).toBeVisible();
    await box(page).press("Control+Enter");
    await expect(box(page)).toHaveValue("Still writing");
    await expect(page.getByRole("button", { name: "Send", exact: true })).toBeDisabled();
    await page.evaluate(() => window.dispatchEvent(new Event("finish")));
    await expect(page.getByText("The recording was empty. Try recording again.")).toBeVisible();
    await expect(page.getByText("Preparing voice message")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled();
    await expect(box(page)).toHaveValue("Still writing");
});

test("a recorder error releases the composer without waiting for Stop", async ({ page }) => {
    await delayedRecorder(page);
    await open(page, "studio");
    await box(page).fill("Still writing");
    await page.getByRole("button", { name: "Record a voice message" }).click();
    await expect(page.getByRole("button", { name: "Stop recording" })).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event("interrupted")));
    await expect(page.getByText("This browser couldn't prepare the recording.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled();
    await expect(box(page)).toHaveValue("Still writing");
});
