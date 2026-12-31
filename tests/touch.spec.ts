import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { settled } from "./browsers.ts";
import { hold, pull } from "./fingers.ts";

/** A phone, as far as each browser can act like one. */
test.use({
    viewport: { width: 390, height: 780 },
    hasTouch: true,
    isMobile: ({ browserName }, use) => use(browserName !== "firefox"),
    launchOptions: [
        ({ browserName, launchOptions }, use) =>
            use(
                browserName === "firefox"
                    ? {
                          ...launchOptions,
                          // Coarse, and unable to hover.
                          firefoxUserPrefs: {
                              ...launchOptions.firefoxUserPrefs,
                              "ui.primaryPointerCapabilities": 1,
                              "ui.allPointerCapabilities": 1,
                          },
                      }
                    : launchOptions,
            ),
        { scope: "worker" },
    ],
});

const chat = (page: Page, name: string) => page.locator("[data-chat]", { hasText: name }).first();
const conversation = (page: Page) => page.locator("main[aria-label]");
const bubble = (page: Page, text: string) => page.locator("[data-bubble]", { hasText: text }).last();
const menu = (page: Page) => page.getByRole("menu");
/** How many steps Back the page has added for itself. */
const steps = (page: Page) => page.evaluate(() => (history.state as { depth?: number } | null)?.depth ?? 0);
const back = async (page: Page) => {
    await page.evaluate(() => history.back());
};

test.beforeEach(async ({ page }) => {
    await page.goto("/?demo");
    await chat(page, "Daniela Ibarra").waitFor();
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
});

test("a swipe archives a chat, which can be undone", async ({ page }) => {
    await pull(chat(page, "Kavya Rao"), { x: -120 }, async () => {
        await expect(page.locator("[data-armed] [data-way=left]")).toBeVisible();
    });
    await expect(chat(page, "Kavya Rao")).toHaveCount(0);
    await expect(conversation(page)).toHaveCount(0);
    await page.getByRole("button", { name: "Undo" }).tap();
    await expect(conversation(page)).toHaveAccessibleName("Kavya Rao");
});

test("a swipe the other way marks a chat as read, and as unread again", async ({ page }) => {
    const row = chat(page, "Daniela Ibarra");
    await expect(row.getByLabel(/unread/i)).toBeVisible();
    await pull(row, { x: 120 });
    await expect(row.getByLabel(/unread/i)).toHaveCount(0);
    await expect(page.locator("[data-swipe]")).toHaveCount(0);
    await pull(row, { x: 120 });
    await expect(row.getByLabel("Marked unread")).toBeVisible();
    await expect(conversation(page)).toHaveCount(0);
});

test("a short pull, or one up or down, does nothing", async ({ page }) => {
    const row = chat(page, "Daniela Ibarra");
    await pull(row, { x: -50 });
    await expect(page.locator("[data-swipe]")).toHaveCount(0);
    await pull(row, { x: -60, y: -90 });
    await expect(page.locator("[data-swipe]")).toHaveCount(0);
    await expect(row.getByLabel(/unread/i)).toBeVisible();
    await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);
    await expect(conversation(page)).toHaveCount(0);
});

test("a long press on a chat opens its menu at the bottom, and Back closes only that", async ({ page }) => {
    for (const row of [chat(page, "Daniela Ibarra"), chat(page, "Ingrid Lindqvist")]) {
        await hold(row, menu(page));
        await expect(menu(page).getByRole("menuitem", { name: "Archive" })).toBeVisible();
        await expect
            .poll(async () => {
                const box = await menu(page).boundingBox();
                return box && [Math.round(box.x), Math.round(box.width), Math.round(box.y + box.height)];
            })
            .toEqual([0, 390, 780]);
        await expect.poll(() => steps(page)).toBe(1);
        await back(page);
        await expect(menu(page)).toHaveCount(0);
        await expect(conversation(page)).toHaveCount(0);
        await expect.poll(() => steps(page)).toBe(0);
    }
});

test("details that were left open don't cover the next chat after a reload", async ({ page }) => {
    await chat(page, "Studio move").tap();
    await page.getByRole("button", { name: "Details", exact: true }).tap({ position: { x: 60, y: 20 } });
    await expect(page.getByRole("dialog", { name: "Details" })).toBeVisible();
    await page.reload();
    await chat(page, "Studio move").tap();
    await expect(conversation(page)).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("Back closes one thing at a time, and the page's own buttons leave no steps behind", async ({ page }) => {
    await chat(page, "Studio move").tap();
    await expect(conversation(page)).toBeVisible();
    await expect.poll(() => steps(page)).toBe(1);
    // On a phone the name opens the details.
    await page.getByRole("button", { name: "Details", exact: true }).tap({ position: { x: 60, y: 20 } });
    const details = page.getByRole("dialog", { name: "Details" });
    await expect(details).toBeVisible();
    await expect.poll(() => steps(page)).toBe(2);
    await back(page);
    await expect(details).toHaveCount(0);
    await expect(conversation(page)).toBeVisible();
    await back(page);
    await expect(conversation(page)).toHaveCount(0);
    await expect.poll(() => steps(page)).toBe(0);

    // A menu makes way for a dialog, so there is still one step for what is on top.
    await chat(page, "Studio move").tap();
    await page.getByRole("button", { name: "More for this chat" }).tap();
    await menu(page).getByRole("menuitem", { name: "Leave and delete" }).tap();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect.poll(() => steps(page)).toBe(2);
    await page.getByRole("button", { name: "Cancel" }).tap();
    await expect.poll(() => steps(page)).toBe(1);
    await page.getByRole("button", { name: "Back to chats" }).tap();
    await expect(conversation(page)).toHaveCount(0);
    await expect.poll(() => steps(page)).toBe(0);
});

test("a long press leads to picking several chats, and Back ends it", async ({ page }) => {
    await hold(chat(page, "Studio move"), menu(page));
    await page.getByRole("menuitem", { name: "Select" }).tap();
    await chat(page, "Kavya Rao").tap();
    await expect(page.getByText("2 selected")).toBeVisible();
    await expect(conversation(page)).toHaveCount(0);
    const clean = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]);
    expect((await clean.analyze()).violations).toEqual([]);
    await expect.poll(() => steps(page)).toBe(1);
    await back(page);
    await expect(page.getByText("2 selected")).toHaveCount(0);
    await expect(conversation(page)).toHaveCount(0);
    await expect.poll(() => steps(page)).toBe(0);
});

test("Back from a message that a quote led to goes to where the person was, and then to the list", async ({ page }) => {
    await chat(page, "Nadia Haddad").tap();
    await expect(conversation(page)).toBeVisible();
    const top = () => page.getByRole("log").evaluate((el) => el.scrollTop);
    // Playwright may scroll the quote into view before it taps, so the place to come back to is the one at the tap.
    await page.getByRole("log").evaluate((el) => {
        el.addEventListener("click", () => (el.dataset.tapped = String(el.scrollTop)), { capture: true, once: true });
    });
    await page
        .getByRole("button", { name: /^Go to the message from/ })
        .last()
        .tap();
    await expect.poll(() => page.evaluate(() => !!document.activeElement?.matches("[data-msg]"))).toBe(true);
    const left = Number(await page.getByRole("log").getAttribute("data-tapped"));
    expect(left).toBeGreaterThan(0);
    // Going to the message moved the chat, so coming back has something to undo.
    expect(Math.abs((await top()) - left)).toBeGreaterThan(10);
    await expect.poll(() => steps(page)).toBe(1);
    await back(page);
    await expect(conversation(page)).toBeVisible();
    await expect.poll(async () => Math.abs((await top()) - left)).toBeLessThan(2);
    await expect.poll(() => steps(page)).toBe(1);
    await back(page);
    await expect(conversation(page)).toHaveCount(0);
    await expect.poll(() => steps(page)).toBe(0);
});

test("the installed app fills the screen of a phone", async ({ page }) => {
    const address = await page.locator('link[rel="manifest"]').getAttribute("href");
    const manifest = (await (await page.request.get(address ?? "")).json()) as { display: string };
    expect(manifest.display).toBe("standalone");
    // The two differ in nothing else.
    const other = (await (await page.request.get("/desktop.webmanifest")).json()) as { display: string };
    expect({ ...other, display: "standalone" }).toEqual(manifest);
});

test("a draft in the list of drafts is discarded with a tap, and a swipe does nothing there", async ({ page }) => {
    await chat(page, "Studio move").tap();
    await page.getByRole("textbox", { name: /^Message / }).fill("Half a thought");
    await back(page);
    await page.getByRole("button", { name: /^Filter chats/ }).tap();
    await page.getByRole("menuitemradio", { name: "Drafts", exact: true }).tap();
    await expect(menu(page)).toHaveCount(0);
    await pull(chat(page, "Studio move"), { x: -120 });
    await expect(chat(page, "Studio move")).toContainText("Half a thought");
    await hold(chat(page, "Studio move"), menu(page));
    await back(page);
    await expect(menu(page)).toHaveCount(0);
    await page.getByRole("button", { name: "Discard the draft to Studio move" }).tap();
    await expect(chat(page, "Studio move")).toHaveCount(0);
    await expect(conversation(page)).toHaveCount(0);
});

test("a reload with a chat open leaves no dead step Back", async ({ page }) => {
    await chat(page, "Studio move").tap();
    await expect.poll(() => steps(page)).toBe(1);
    await page.reload();
    await chat(page, "Studio move").waitFor();
    await expect.poll(() => steps(page)).toBe(0);
});

test("a reload while the details open doesn't leave the page", async ({ page }) => {
    // Chrome then keeps the number of the new step, but stands at the one before it.
    const adding = new Promise<void>((resolve) => void page.exposeFunction("addingLast", resolve));
    await page.addInitScript(() => {
        const push = history.pushState.bind(history);
        history.pushState = (state: { depth: number }, title) => {
            if (state.depth === 2) {
                (window as unknown as { addingLast: () => void }).addingLast();
                const start = performance.now();
                while (performance.now() - start < 100);
            }
            push(state, title);
        };
    });
    await page.reload();
    await chat(page, "Studio move").tap();
    // The reload can come before the tap is over.
    const opened = page
        .getByRole("button", { name: "Details", exact: true })
        .tap({ position: { x: 60, y: 20 } })
        .catch(() => undefined);
    await adding;
    await page.reload();
    await opened;
    await expect(chat(page, "Studio move")).toBeVisible();
    // Going back takes a moment.
    await page.waitForTimeout(1000);
    await expect(chat(page, "Studio move")).toBeVisible();
    expect(await steps(page)).toBe(0);
});

test("a swipe on a message answers it", async ({ page }) => {
    await chat(page, "Studio move").tap();
    await pull(bubble(page, "Do we need boxes"), { x: 110 });
    await expect(page.getByRole("button", { name: "Cancel reply" })).toBeVisible();
    await expect(page.locator("#composer")).toBeFocused();
    await expect(page.locator("[data-swipe]")).toHaveCount(0);
});

test("a long press on a message offers reactions and what else can be done", async ({ page }) => {
    await chat(page, "Studio move").tap();
    const message = bubble(page, "Do we need boxes");
    await hold(message, menu(page));
    await expect(menu(page).getByRole("menuitem", { name: "Reply", exact: true })).toBeVisible();
    const found = await new AxeBuilder({ page }).include(".menu").disableRules(["region"]).analyze();
    expect(found.violations).toEqual([]);
    await menu(page).getByRole("menuitem", { name: "React with 👍" }).tap();
    const row = page.locator("[data-msg]", { has: message });
    await expect(row.getByRole("button", { name: /👍/ })).toBeVisible();

    await hold(message, menu(page));
    await menu(page).getByRole("menuitem", { name: "Take back 👍" }).tap();
    await expect(row.getByRole("button", { name: /👍/ })).toHaveCount(0);

    await hold(message, menu(page));
    await menu(page).getByRole("menuitem", { name: "More reactions" }).tap();
    const all = page.getByRole("dialog", { name: "Choose a reaction" });
    // The keyboard would cover the emoji.
    await expect(all.getByLabel("Find an emoji")).not.toBeFocused();
    await all.getByLabel("Find an emoji").fill("rocket");
    await all.getByRole("button", { name: "rocket" }).tap();
    await expect(all).toHaveCount(0);
    await expect(row.getByRole("button", { name: /🚀/ })).toBeVisible();
});

test("a double tap adds the chosen reaction once", async ({ page }) => {
    await page.getByRole("button", { name: "Settings" }).tap();
    await page.getByLabel("Double-tap a message to react").selectOption("❤️");
    await page.getByRole("button", { name: "Close", exact: true }).tap();
    await chat(page, "Studio move").tap();
    const message = bubble(page, "Do we need boxes");
    const row = page.locator("[data-msg]", { has: message });
    await message.tap();
    await page.waitForTimeout(500);
    await expect(row.getByRole("button", { name: /❤️/ })).toHaveCount(0);
    await message.tap();
    await message.tap();
    await expect(row.getByRole("button", { name: /❤️/ })).toBeVisible();
});

test("a photo can be pulled down to put it away", async ({ page }) => {
    await chat(page, "Nadia Haddad").tap();
    const small = page.getByRole("button", { name: "Open photo cabin.jpg" });
    await expect(small.locator("img")).toBeVisible();
    await small.tap();
    const viewer = page.getByRole("dialog", { name: /^Photo/ });
    const photo = viewer.locator("img");
    await expect(photo).toBeVisible();
    await pull(photo, { y: 40 });
    await expect(viewer).toBeVisible();
    await pull(photo, { y: 160 });
    await expect(viewer).toHaveCount(0);
    await expect(conversation(page)).toBeVisible();
});

test("the page makes room for a keyboard that the browser lays over it", async ({ page }) => {
    await chat(page, "Studio move").tap();
    const keyboard = (height: number) =>
        page.evaluate((height) => {
            Object.defineProperty(visualViewport, "height", { configurable: true, value: innerHeight - height });
            visualViewport?.dispatchEvent(new Event("resize"));
        }, height);
    await keyboard(320);
    await expect(page.getByRole("heading", { name: "Studio move" })).toBeInViewport();
    const bottom = async () => {
        const box = await page.locator("#composer").boundingBox();
        return box ? box.y + box.height : Infinity;
    };
    await expect.poll(bottom).toBeLessThan(460);
    await keyboard(0);
    await expect.poll(bottom).toBeGreaterThan(600);
});

test("everything fits, and buttons are large enough for a finger", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    const small = () =>
        page.evaluate(() =>
            [...document.querySelectorAll<HTMLElement>("nav button, header button, .icon-btn")]
                .filter((b) => b.checkVisibility() && !b.closest(".message-tools"))
                .map((b) => ({ name: b.ariaLabel, box: b.getBoundingClientRect() }))
                .filter(({ box }) => box.width < 40 || box.height < 40)
                .map(({ name }) => name),
        );
    const sideways = () => page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    // The page's outline is the same as in a small window on a computer.
    const wcag = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
    const axe = async () => (await new AxeBuilder({ page }).withTags(wcag).analyze()).violations;
    expect(await small()).toEqual([]);
    expect(await sideways()).toBe(false);
    expect(await axe()).toEqual([]);
    // The list has the whole width, with the networks below it.
    expect((await page.getByRole("region", { name: "Chats" }).boundingBox())?.width).toBe(360);
    await page.getByRole("button", { name: /^Signal/ }).tap();
    await expect(page.getByRole("button", { name: /Showing Inbox in Signal/ })).toBeVisible();
    await page.getByRole("button", { name: /^Inbox/ }).tap();

    await chat(page, "Studio move").tap();
    await expect(conversation(page)).toBeVisible();
    await settled(page);
    expect(await small()).toEqual([]);
    expect(await sideways()).toBe(false);
    expect(await axe()).toEqual([]);
    // Safari enlarges the page around a field with smaller text.
    const size = await page.locator("#composer").evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize));
    expect(size).toBeGreaterThanOrEqual(16);
});

test("the outbox fits a phone, and Back leads to it from a chat", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await page.getByRole("button", { name: /^Outbox/ }).tap();
    const list = page.getByRole("list", { name: "Messages that haven't arrived" });
    const heights = await list
        .getByRole("button")
        .evaluateAll((all) => all.map((b) => Math.round(b.getBoundingClientRect().height)));
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(40);
    await list.getByRole("button", { name: /^Jonah Whitlock/ }).tap();
    await expect(conversation(page)).toHaveAccessibleName("Jonah Whitlock");
    await back(page);
    await expect(list).toBeVisible();
    await list
        .getByRole("listitem")
        .filter({ hasText: "Jonah Whitlock" })
        .getByRole("button", { name: /^Delete/ })
        .tap();
    await expect(list.getByRole("listitem")).toHaveCount(3);
});

test("a tablet keeps the list beside the chat, and Back leaves both alone", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await chat(page, "Studio move").tap();
    await expect(conversation(page)).toBeVisible();
    await expect(chat(page, "Daniela Ibarra")).toBeVisible();
    expect(await steps(page)).toBe(0);
    await pull(chat(page, "Kavya Rao"), { x: -110 });
    await expect(chat(page, "Kavya Rao")).toHaveCount(0);
    await expect(conversation(page)).toHaveAccessibleName("Studio move");
});

test("a day in a chat, and Back to where the person was", async ({ page }) => {
    await chat(page, "Sunday lunch").tap();
    const log = page.getByRole("log");
    const newest = log.locator("[data-msg]").last();
    await expect(newest).toBeInViewport();
    await page.getByRole("button", { name: "More for this chat" }).tap();
    await menu(page).getByRole("menuitem", { name: "Go to a date" }).tap();
    const field = page.getByLabel("Show the messages from");
    await field.fill("2001-02-03");
    await page.getByRole("button", { name: "Go", exact: true }).tap();
    await expect(log.locator("[data-found]")).toBeInViewport();
    await back(page);
    await expect(newest).toBeInViewport();
    await expect(conversation(page)).toHaveAccessibleName("Sunday lunch");
});

test("a thread covers the screen, its messages have their menu, and Back closes it", async ({ page }) => {
    await chat(page, "Board game night").click();
    await page.getByRole("button", { name: /^Open the thread with 3 replies/ }).click();
    const thread = page.getByRole("dialog", { name: "Thread" });
    await expect(thread.locator("[data-msg]")).toHaveCount(4);
    expect((await thread.boundingBox())?.width).toBe(390);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    const reply = thread.locator("[data-bubble]", { hasText: "I can, if someone brings chairs" });
    await hold(reply, menu(page));
    await menu(page).getByRole("menuitem", { name: "React with 👍" }).click();
    await expect(thread.getByRole("button", { name: /^👍, 1/ })).toBeVisible();
    await thread.getByRole("textbox", { name: "Reply in this thread on Discord" }).fill("I'll bring crisps");
    await thread.getByRole("button", { name: "Send" }).tap();
    await expect(thread.locator("[data-msg]").last()).toContainText("I'll bring crisps");
    await back(page);
    await expect(thread).toHaveCount(0);
    await expect(conversation(page)).toBeVisible();
    await page.getByRole("button", { name: /^Open the thread with 4 replies/ }).click();
    await hold(reply, menu(page));
    await menu(page).getByRole("menuitem", { name: "Show in chat" }).click();
    await expect(thread).toHaveCount(0);
    await expect(page.locator("[data-found]")).toContainText("I can, if someone brings chairs");
});

test("new chats and groups fit the screen, and Back closes them", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    const start = page.getByRole("button", { name: "New chat", exact: true });
    const fits = async (name: string) => {
        const dialog = page.getByRole("dialog", { name });
        await expect(dialog).toBeInViewport({ ratio: 1 });
        expect(await dialog.evaluate((d) => d.scrollWidth - d.clientWidth)).toBe(0);
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    };
    await start.click();
    await fits("New chat");
    await page.getByRole("button", { name: "New group" }).click();
    await fits("New group");
    await expect(page.getByRole("button", { name: "Create group" })).toBeInViewport();
    await expect.poll(() => steps(page)).toBe(1);
    await back(page);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(start).toBeVisible();
});
