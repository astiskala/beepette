import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { command, isNoise } from "./browsers.ts";

const row = (page: Page, id: string) => page.locator(`[data-chat="${id}"]`);
const box = (page: Page) => page.getByRole("textbox", { name: /^Message / });
const log = (page: Page) => page.getByRole("log");

let problems: string[];
test.beforeEach(async ({ page }) => {
    problems = [];
    // Blocked requests and content policy violations arrive here as console errors.
    page.on("console", (m) => m.type() === "error" && !isNoise(m.text()) && problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(e.message));
    page.on(
        "request",
        (r) => new URL(r.url()).hostname !== "127.0.0.1" && !/^(?:data|blob):/.test(r.url()) && problems.push(r.url()),
    );
    await page.goto("/?demo");
    await expect(row(page, "family")).toBeVisible();
});
test.afterEach(() => expect(problems).toEqual([]));

test("shows local protocol logos in the rail and chat badges", async ({ page }) => {
    const rail = page.getByRole("navigation", { name: "Networks" });
    const icons = rail.locator("img");
    await expect(icons).toHaveCount(8);
    await expect
        .poll(() => icons.evaluateAll((elements: HTMLImageElement[]) => elements.every((img) => img.naturalWidth > 0)))
        .toBe(true);
    const whatsApp = rail.getByRole("button", { name: /^WhatsApp/ });
    const source = await whatsApp.locator("img").getAttribute("src");
    const mergedIcons = row(page, "merged-nadia").locator("img:not([src^='blob:'])");
    await expect(mergedIcons).toHaveCount(2);
    expect(await mergedIcons.evaluateAll((elements) => elements.map((img) => img.getAttribute("src")))).toContain(
        source,
    );
    await expect(row(page, "mixed").locator('[data-short="?"]')).toHaveCount(1);
});

test("opens a chat even if its picture loads while the mouse button is down", async ({ page }) => {
    const face = row(page, "daniela").locator("img[src^='blob:']");
    await expect(face).toBeVisible();
    const { x, y, width, height } = (await face.boundingBox())!;
    await page.mouse.move(x + width / 2, y + height / 2);
    await page.mouse.down();
    await face.evaluate((el) => el.replaceWith(el.cloneNode(true)));
    await page.mouse.up();
    await expect(log(page)).toBeVisible();
});

test("a merged chat answers where the last message came in, unless the person picks", async ({ page }) => {
    await row(page, "merged-nadia").click();
    await expect(page.getByRole("textbox", { name: "Message Nadia Haddad on WhatsApp, Personal" })).toBeVisible();
    await box(page).fill("On my way");
    await page.getByRole("button", { name: /^Send on WhatsApp, Personal/ }).click();
    await page.getByRole("menuitemradio", { name: "Signal" }).click();
    await expect(page.getByRole("textbox", { name: "Message Nadia Haddad on Signal" })).toHaveValue("On my way");
    await box(page).press("Control+Enter");
    await expect(page.locator('[data-msg^="nadia-si/local-"]')).toHaveCount(1);
    // The person's own message is the last one now.
    await box(page).fill("Nearly there");
    await box(page).press("Control+Enter");
    await expect(page.locator('[data-msg^="nadia-si/local-"]')).toHaveCount(2);
});

test("a reply goes out on the network of the message, and the chat stays there", async ({ page }) => {
    await row(page, "merged-nadia").click();
    await log(page).getByText("Booking is in here").hover();
    await page.getByRole("button", { name: /^Reply to Nadia Haddad: Booking is in here/ }).click();
    await expect(page.getByRole("textbox", { name: "Message Nadia Haddad on Signal" })).toBeFocused();
    await page.keyboard.type("Noted");
    await page.keyboard.press("Control+Enter");
    await expect(page.locator('[data-msg^="nadia-si/local-"]')).toHaveCount(1);
    await expect(page.getByRole("textbox", { name: "Message Nadia Haddad on Signal" })).toHaveValue("");
});

test("a default network is set in the details, and shows where the network is picked", async ({ page }) => {
    await row(page, "merged-nadia").click();
    await page.getByRole("button", { name: "Details" }).click();
    await page.getByRole("combobox", { name: "Default network" }).selectOption("Signal");
    // Her last message came in on WhatsApp, so that is still where the answer goes.
    await page.getByRole("button", { name: /^Send on WhatsApp, Personal/ }).click();
    await expect(page.getByRole("menuitemradio", { name: "Signal Default" })).toBeVisible();
});

test("chats with an unclear network are readable but have no composer", async ({ page }) => {
    await row(page, "mixed").click();
    await expect(page.getByText(/more than one network \(Google Messages, WhatsApp\)/)).toBeVisible();
    await expect(log(page).getByText("New number, it's Mirela")).toBeVisible();
    await expect(box(page)).toHaveCount(0);
});

test("drafts stay with their own chat", async ({ page }) => {
    await row(page, "daniela").click();
    await box(page).fill("for Daniela");
    await row(page, "kavya").click();
    await expect(box(page)).toHaveValue("");
    await row(page, "daniela").click();
    await expect(box(page)).toHaveValue("for Daniela");
});

test("letters move and archive, but only outside text boxes", async ({ page }) => {
    await row(page, "studio").click();
    await page.keyboard.press("j");
    await expect(row(page, "daniela")).toHaveAttribute("aria-current", "true");
    await page.keyboard.press("e");
    await expect(row(page, "daniela")).toHaveCount(0);
    // The next chat is ready to open, and stays unread until the person does.
    await expect(row(page, "kavya")).toBeFocused();
    await expect(row(page, "kavya")).not.toHaveAttribute("aria-current");
    await page.keyboard.press("j");
    await expect(row(page, "kavya")).toHaveAttribute("aria-current", "true");
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(row(page, "daniela")).toBeVisible();
    await box(page).fill("");
    await box(page).pressSequentially("jeep?");
    await expect(box(page)).toHaveValue("jeep?");
    await expect(row(page, "daniela")).toHaveAttribute("aria-current", "true");
});

test("holding a letter down changes one chat, not one after another", async ({ page }) => {
    await row(page, "studio").click();
    await page.keyboard.down("e");
    await page.keyboard.down("e");
    await page.keyboard.up("e");
    await expect(row(page, "studio")).toHaveCount(0);
    await expect(row(page, "daniela")).toBeFocused();
});

test("archives a chat on reply only when that is turned on, and undoes it", async ({ page }) => {
    const reply = async (text: string) => {
        await row(page, "studio").click();
        await page.getByRole("textbox", { name: /^Message / }).fill(text);
        await page.keyboard.press("Control+Enter");
    };
    await reply("Still here");
    await expect(page.getByRole("log").getByRole("img", { name: "Delivered" }).last()).toBeVisible();
    await expect(row(page, "studio")).toBeVisible();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const setting = page.getByRole("checkbox", { name: "Archive chats when you reply" });
    await expect(setting).not.toBeChecked();
    await setting.check();
    await page.reload();
    await reply("All sorted");
    await expect(row(page, "studio")).toHaveCount(0);
    await expect(page.getByRole("log")).toHaveCount(0);
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(row(page, "studio")).toBeVisible();
    await expect(page.getByRole("log").getByText("All sorted")).toBeVisible();
});

test("the palette finds archived chats and closes with Escape", async ({ page }) => {
    await command(page, "k");
    await page.getByRole("combobox").fill("wanjiru");
    await expect(page.getByRole("option").first()).toContainText("Wanjiru");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 2 })).toContainText("Wanjiru");
    await command(page, "k");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a message that didn't go out can be sent again or deleted", async ({ page }) => {
    await row(page, "jonah").click();
    const failed = log(page).locator("[data-msg]").filter({ hasText: "Yes, come by any evening" });
    await expect(failed).toContainText("Not sent");
    await failed.getByRole("button", { name: "Try again" }).click();
    await expect(failed.getByLabel("Delivered")).toBeVisible();
    await page.reload();
    await row(page, "jonah").click();
    await failed.getByRole("button", { name: "Delete" }).click();
    await expect(failed).toHaveCount(0);
});

test("notifications stay off when the browser refuses them", async ({ page }) => {
    await page.evaluate(() => (Notification.requestPermission = () => Promise.resolve("denied")));
    await command(page, ",");
    await page.getByLabel("Notifications").selectOption("name");
    await expect(page.getByRole("alert")).toContainText("Your browser blocks notifications");
    await expect(page.getByLabel("Notifications")).toHaveValue("off");
});

test("the row menu pins a chat", async ({ page }) => {
    await row(page, "kavya").click({ button: "right" });
    await page.getByRole("menuitem", { name: /^Pin/ }).click();
    await expect(page.getByRole("group", { name: "Pinned" }).locator('[data-chat="kavya"]')).toBeVisible();
});

test("reading an unread chat keeps it among the unread ones until you leave it", async ({ page }) => {
    await page.getByRole("button", { name: /^Filter chats/ }).click();
    await page.getByRole("menuitemradio", { name: /^Unread/ }).click();
    await row(page, "studio").click();
    await expect(row(page, "studio")).toBeVisible();
    await row(page, "daniela").click();
    await expect(row(page, "studio")).toHaveCount(0);
});

test("loading older messages keeps the reading position", async ({ page }) => {
    await row(page, "family").click();
    const rows = page.locator("[data-msg]");
    const before = await rows.count();
    // A message already in view must not move when older ones land above it.
    const top = await log(page).evaluate((el) => {
        el.scrollTop = 250;
        const view = el.getBoundingClientRect();
        const first = [...el.querySelectorAll<HTMLElement>("[data-msg]")].find(
            (r) => r.getBoundingClientRect().top > view.top,
        )!;
        first.id = "watched";
        return first.getBoundingClientRect().top;
    });
    await expect.poll(() => rows.count()).toBeGreaterThan(before);
    const after = await page.locator("#watched").evaluate((e) => e.getBoundingClientRect().top);
    expect(Math.abs(after - top)).toBeLessThan(2);
});

test("a thousand archived chats keep the page small", async ({ page }) => {
    await page.getByRole("button", { name: "Archive", exact: true }).click();
    await expect(page.locator("[aria-setsize]").first()).toHaveAttribute("aria-setsize", /9\d\d/);
    expect(await page.locator("[data-chat]").count()).toBeLessThan(60);
});

test("on a phone width, the list and the chat take turns", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    // Firefox lays the page out a moment later, and a click during that hits nothing.
    await expect.poll(() => page.evaluate(() => document.documentElement.clientWidth)).toBe(360);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await row(page, "ingrid").click();
    await expect(page.getByText("Can't be read yet").last()).toBeVisible();
    await expect(row(page, "ingrid")).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
    await page.getByRole("button", { name: "Back to chats" }).click();
    await expect(row(page, "ingrid")).toBeVisible();
});

for (const colorScheme of ["light", "dark"] as const) {
    test(`no accessibility violations, ${colorScheme}`, async ({ page }) => {
        await page.emulateMedia({ colorScheme });
        const check = async () =>
            expect(
                (await new AxeBuilder({ page }).analyze()).violations.map((v) => [
                    v.id,
                    v.nodes.map((n) => n.html.slice(0, 160)),
                ]),
            ).toEqual([]);
        await row(page, "family").click();
        await page.getByRole("button", { name: "Details" }).click();
        await check();
        await row(page, "jonah").click();
        await check();
        await command(page, "k");
        await expect(page.getByRole("combobox", { name: "Find a chat or action" })).toBeVisible();
        await check();
        await page.keyboard.press("Escape");
        await page.getByRole("button", { name: "Shortcuts and about" }).click();
        await check();
        await page.keyboard.press("Escape");
        await page.getByRole("button", { name: "Settings" }).click();
        await page.getByText("About", { exact: true }).click();
        await check();
        await page.goto("/");
        await expect(page.getByRole("link", { name: "Beepette on GitHub" })).toBeVisible();
        await check();
    });
}

test("merges two chats from the keyboard, and takes it back", async ({ page }) => {
    await row(page, "kavya").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Merge with another chat" }).click();
    const dialog = page.getByRole("dialog", { name: "Merge chats" });
    await expect(dialog.getByRole("button", { name: "Merge", exact: true })).toBeDisabled();
    // A long list scrolls inside its own space.
    const [list, name] = [dialog.getByRole("group", { name: "Chats" }), dialog.getByLabel("Name")];
    expect(await list.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    const at = await name.boundingBox();
    const over = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest("label")?.textContent, [
        (at?.x ?? 0) + 20,
        (at?.y ?? 0) + 10,
    ] as const);
    expect(over).toBe("Name");
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations.map((v) => v.id)).toEqual([]);
    await dialog.getByRole("searchbox", { name: "Find a chat" }).fill("daniela");
    // How many times Tab is pressed to get here differs between browsers.
    await dialog.getByRole("checkbox", { name: "Daniela Ibarra Google Messages" }).focus();
    await page.keyboard.press("Space");
    await dialog.getByLabel("Name").fill("Both of them");
    await dialog.getByRole("button", { name: "Merge", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Both of them" })).toBeVisible();
    await expect(row(page, "kavya")).toHaveCount(0);
    await expect(row(page, "daniela")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Send on / })).toBeVisible();
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(row(page, "kavya")).toBeVisible();
    await expect(row(page, "daniela")).toBeVisible();
});

test("adds a chat to a merged chat, takes it out and splits the rest", async ({ page }) => {
    await row(page, "merged-nadia").click();
    await page.getByRole("button", { name: "Details" }).click();
    const details = page.getByRole("complementary", { name: "Details" });
    // Taking one out of two would be a split.
    await expect(details.getByRole("button", { name: /^Take out/ })).toHaveCount(0);
    await details.getByRole("button", { name: "Add a chat" }).click();
    const dialog = page.getByRole("dialog", { name: "Add to Nadia Haddad" });
    await dialog.getByRole("searchbox", { name: "Find a chat" }).fill("kavya");
    await dialog.getByRole("checkbox").first().check();
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(row(page, "kavya")).toHaveCount(0);
    await expect(details.getByRole("button", { name: /^Take out/ })).toHaveCount(3);
    await details.getByRole("button", { name: /^Take out Kavya/ }).click();
    await expect(row(page, "kavya")).toBeVisible();
    await details.getByRole("button", { name: "Split into separate chats" }).click();
    await expect(row(page, "merged-nadia")).toHaveCount(0);
    await expect(row(page, "nadia-wa")).toBeVisible();
    await expect(row(page, "nadia-si")).toBeVisible();
});

test("sending a poll leaves an unfinished draft on its network after the default returns", async ({ page }) => {
    await row(page, "merged-nadia").click();
    await page.getByRole("button", { name: "Details" }).click();
    await page.getByRole("combobox", { name: "Default network" }).selectOption("Signal");
    await box(page).fill("Still writing");
    await page.getByRole("button", { name: "Make a poll" }).click();
    const form = page.getByRole("dialog", { name: "Make a poll" });
    await form.getByLabel("Question").fill("Which day?");
    await form.getByLabel("Option 1").fill("Friday");
    await form.getByLabel("Option 2").fill("Saturday");
    await form.getByRole("button", { name: "Send poll" }).click();
    await expect(form).toHaveCount(0);
    await row(page, "studio").click();
    await page.clock.setFixedTime(new Date(Date.now() + 31 * 60_000));
    await row(page, "merged-nadia").click();
    await expect(page.getByRole("textbox", { name: /Message Nadia Haddad on WhatsApp/ })).toHaveValue("Still writing");
    await box(page).fill("");
    await expect(page.getByRole("button", { name: /^Send on Signal/ })).toBeVisible();
});

test("project links use the build revision and open safely from the keyboard", async ({ page }) => {
    const sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    const { version, repository } = JSON.parse(readFileSync("package.json", "utf8")) as {
        version: string;
        repository: { url: string };
    };
    const repo = repository.url.replace(/^git\+|\.git$/g, "");
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://beepette.app/");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Settings" });
    const about = dialog.getByText("About", { exact: true });
    await about.focus();
    await page.keyboard.press("Enter");
    await expect(dialog).toContainText("Beepette " + version);
    await expect(dialog).toContainText("It is not made or endorsed by Beeper");
    const check = async (name: string, path: string) => {
        const link = page.getByRole("link", { name, exact: true });
        await expect(link).toBeFocused();
        await expect(link).toHaveAttribute("href", repo + path);
        await expect(link).toHaveAttribute("target", "_blank");
        await expect(link).toHaveAttribute("rel", "noopener noreferrer");
        await expect(link).toHaveAttribute("title", /new tab/);
    };
    await page.keyboard.press("Tab");
    await check("Commit " + sha.slice(0, 8), "/commit/" + sha);
    for (const [label, path] of [
        ["View source on GitHub", ""],
        ["Licence", "/blob/main/LICENSE"],
    ] as const) {
        await page.keyboard.press("Tab");
        await check(label, path);
    }
    await expect(dialog.locator('a[href$="/issues/new"]')).toHaveCount(0);
    await dialog.getByText("Report a problem", { exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(dialog.locator('a[href$="/issues/new"]')).toHaveCount(1);
    await page.keyboard.press("Tab");
    await check("Open a GitHub issue", "/issues/new");
    for (const address of ["support", "security"]) {
        await page.keyboard.press("Tab");
        await expect(dialog.locator(`a[href="mailto:${address}@beepette.app"]`)).toBeFocused();
    }
    await page.goto("/");
    await page.getByRole("link", { name: "Beeper's terms" }).focus();
    await page.keyboard.press("Tab");
    await check("Beepette on GitHub", "");
    await page.keyboard.press("Tab");
    await expect(page.locator('a[href="mailto:support@beepette.app"]')).toBeFocused();
});
