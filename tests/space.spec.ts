import { expect, test, type Page } from "@playwright/test";

const row = (page: Page, id: string) => page.locator(`[data-chat="${id}"]`);
const box = (page: Page) => page.getByRole("textbox", { name: /^Message / });
const tray = (page: Page) => page.getByRole("list", { name: "Attached files" });
const whole = { ratio: 1 };

test.beforeEach(async ({ page }) => {
    await page.goto("/?demo");
    await expect(row(page, "family")).toBeVisible();
});

const lists = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
        name: `Moving inventory and room measurements for the new studio ${i + 1}.txt`,
        mimeType: "text/plain",
        buffer: Buffer.from("x"),
    }));

for (const [width, height] of [
    [640, 400],
    [800, 500],
    [320, 568],
] as const) {
    test(`many files leave the chat, its account and Send in view at ${width} by ${height}`, async ({ page }) => {
        await row(page, "studio").click();
        await page.setViewportSize({ width, height });
        await page.getByLabel("Files to attach").setInputFiles(lists(12));
        await expect(tray(page).getByRole("listitem")).toHaveCount(12);
        await expect(page.getByText("12 files")).toBeVisible();
        await box(page).fill("One line after another\n".repeat(20));
        const inView = async () => {
            await expect(page.getByRole("heading", { name: "Studio move" })).toBeInViewport(whole);
            await expect(page.getByRole("button", { name: "Send", exact: true })).toBeInViewport(whole);
            await expect(page.locator("main").getByText("WhatsApp, Work").last()).toBeInViewport(whole);
        };
        await inView();
        expect((await page.getByRole("log").boundingBox())?.height).toBeGreaterThan(height < 450 ? 60 : 96);
        const last = page.getByRole("button", { name: /^Remove .* 12\.txt$/ });
        await last.focus();
        await expect(last).toBeInViewport(whole);
        await inView();
        await last.click();
        await expect(tray(page).getByRole("listitem")).toHaveCount(11);
    });
}

test("a long file name keeps its number and type", async ({ page }) => {
    await row(page, "studio").click();
    await page.getByLabel("Files to attach").setInputFiles(lists(2));
    await expect(tray(page).getByText("studio 2.txt", { exact: true })).toBeInViewport(whole);
});

test("a file that can't be sent is named above the tray and can be found from there", async ({ page }) => {
    await row(page, "daniela").click();
    await page.setViewportSize({ width: 640, height: 400 });
    const photo = await page.screenshot({ clip: { x: 0, y: 0, width: 8, height: 8 } });
    await page
        .getByLabel("Files to attach")
        .setInputFiles([
            ...Array.from({ length: 8 }, (_, i) => ({ name: `${i}.png`, mimeType: "image/png", buffer: photo })),
            ...lists(1),
        ]);
    const refused = tray(page).getByText("Google Messages doesn't accept this type of file.");
    await expect(refused).not.toBeInViewport();
    await page.getByRole("button", { name: "1 can't be sent" }).click();
    await expect(refused).toBeInViewport();
});

test("the list gives way to the chat, and gets its width back", async ({ page }) => {
    const divider = page.getByRole("separator", { name: "Chat list width" });
    await page.setViewportSize({ width: 1440, height: 740 });
    await divider.focus();
    for (let i = 0; i < 12; i++) await page.keyboard.press("ArrowRight");
    await expect(divider).toHaveAttribute("aria-valuenow", "480");
    await row(page, "merged-nadia").click();
    await page.setViewportSize({ width: 768, height: 740 });
    await expect(divider).toHaveAttribute("aria-valuemax", "352");
    await expect(divider).toHaveAttribute("aria-valuenow", "352");
    const chat = page.getByRole("main");
    expect((await chat.boundingBox())?.width).toBeGreaterThanOrEqual(360);
    const route = page.getByRole("button", { name: /^Send on / });
    expect(await route.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
    await expect(chat.getByRole("heading", { name: "Nadia Haddad" })).toBeInViewport(whole);
    await page.setViewportSize({ width: 1440, height: 740 });
    await expect(divider).toHaveAttribute("aria-valuenow", "480");
});

/** The contrast between the mark of the chosen one and what it lies on, as WCAG counts it. */
const markContrast = (page: Page, selector: string) =>
    page.locator(selector).evaluate((el) => {
        const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
        if (!canvas) return 0;
        const light = (colour: string) => {
            canvas.fillStyle = colour;
            canvas.fillRect(0, 0, 1, 1);
            const [r = 0, g = 0, b = 0] = [...canvas.getImageData(0, 0, 1, 1).data].map((v) => {
                const c = v / 255;
                return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
            });
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const mark = getComputedStyle(el, "::before");
        if (mark.content === "none") return 0;
        const [a, b] = [light(mark.backgroundColor), light(getComputedStyle(el).backgroundColor)];
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    });

for (const colorScheme of ["light", "dark"] as const) {
    test(`what is chosen can be seen, ${colorScheme}`, async ({ page }) => {
        await page.emulateMedia({ colorScheme });
        await row(page, "studio").click();
        await row(page, "family").hover();
        expect(await markContrast(page, "[data-chat][aria-current]")).toBeGreaterThan(3);
        await page.getByRole("button", { name: "Find a chat or action" }).click();
        for (let i = 0; i < 3; i++) {
            await page.keyboard.press("ArrowDown");
            const active = await page.getByRole("combobox").getAttribute("aria-activedescendant");
            expect(await markContrast(page, "[role=option][aria-selected=true]")).toBeGreaterThan(3);
            await expect(page.locator("[role=option][aria-selected=true]")).toHaveAttribute("id", active ?? "");
        }
    });
}

test("shows pinned names whole at the usual width, without pushing the chats below out of place", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/?demo");
    const pins = page.getByRole("group", { name: "Pinned" });
    await expect(pins.getByRole("button")).toHaveCount(4);
    const cut = await pins.getByRole("button").evaluateAll((all) =>
        all.flatMap((b) => {
            const name = b.lastElementChild;
            if (!name) return ["no name"];
            const whole = name.scrollWidth <= name.clientWidth && name.scrollHeight <= name.clientHeight + 1;
            return whole ? [] : [name.textContent];
        }),
    );
    expect(cut).toEqual([]);
    const gap = () =>
        page.evaluate(() => {
            const top = document.querySelector("li [data-chat]")?.getBoundingClientRect().top ?? NaN;
            return Math.round(
                top - (document.querySelector("[aria-label=Pinned]")?.getBoundingClientRect().bottom ?? NaN),
            );
        });
    await expect.poll(gap).toBeGreaterThanOrEqual(0);
    expect(await gap()).toBeLessThan(10);
});

test("the lists stand on the left, and the name of the open one never wraps", async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 740 });
    const lists = page.getByRole("group", { name: "Show" });
    await expect(lists.getByRole("button")).toHaveCount(7);
    await lists.getByRole("button", { name: "Low priority" }).click();
    const name = page.getByRole("heading", { name: "Low priority", exact: true });
    await expect(name).toBeVisible();
    // The rail has the other lists, so the name offers them only within a network or label.
    await expect(page.getByRole("button", { name: /^Showing/ })).toHaveCount(0);
    expect((await name.boundingBox())?.height).toBeLessThan(40);
    await page
        .getByRole("button", { name: /^WhatsApp/ })
        .first()
        .click();
    await page.getByRole("button", { name: "Showing Inbox in WhatsApp. Change" }).click();
    await page.getByRole("menuitemradio", { name: "Archive" }).click();
    await expect(page.getByRole("button", { name: "Showing Archive in WhatsApp. Change" })).toBeVisible();
    await lists.getByRole("button", { name: /^Inbox/ }).click();
    await expect(page.getByRole("heading", { name: "Inbox", exact: true })).toBeVisible();
});

test("the lists come in the same order in the rail and the menu, and their numbers count up", async ({ page }) => {
    const names = ["Inbox", "Activity", "Requests", "Low priority", "Snoozed", "Archive", "Outbox"];
    const rail = page.getByRole("group", { name: "Show" }).getByRole("button");
    await expect(rail).toHaveCount(names.length);
    for (const [i, name] of names.entries()) await expect(rail.nth(i)).toHaveAttribute("title", `${name} (${i + 1})`);
    await page
        .getByRole("button", { name: /^WhatsApp/ })
        .first()
        .click();
    await page.getByRole("button", { name: "Showing Inbox in WhatsApp. Change" }).click();
    // Only what WhatsApp has something in.
    const offered = names.filter((name) => name !== "Requests" && name !== "Snoozed");
    await expect(page.getByRole("menuitemradio")).toContainText(offered);
});

test("a number opens a list, and stays a number in a message", async ({ page }) => {
    await page.keyboard.press("6");
    await expect(page.getByRole("heading", { name: "Archive", exact: true })).toBeVisible();
    await expect(page.getByRole("group", { name: "Show" }).getByTitle("Archive (6)")).toBeVisible();
    await page.keyboard.press("1");
    await expect(page.getByRole("heading", { name: "Inbox", exact: true })).toBeVisible();
    await page.locator('[data-chat="studio"]').click();
    const box = page.getByRole("textbox", { name: /^Message / });
    await box.pressSequentially("At 6");
    await expect(box).toHaveValue("At 6");
    await expect(page.getByRole("heading", { name: "Inbox", exact: true })).toBeVisible();
});

test("pointing at a group message keeps its lines and neighbours still", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 550 });
    await row(page, "studio").click();
    const log = page.getByRole("log");
    const message = log.getByText(/Crates. They stack/);
    await expect(message).toBeInViewport();
    await page.mouse.move(0, 0);
    await expect(log.getByRole("button", { name: /Reply to Greta.*Crates/ })).toHaveCount(0);
    const before = await message.boundingBox();
    await message.hover();
    await expect(log.getByRole("button", { name: /Reply to Greta.*Crates/ })).toBeInViewport({ ratio: 1 });
    expect(await message.boundingBox()).toEqual(before);
});

test("notification choices fit the settings window", async ({ page }) => {
    await page.setViewportSize({ width: 340, height: 480 });
    await page.getByRole("button", { name: "Settings" }).click();
    const select = page.getByRole("combobox", { name: "Notifications" });
    await expect(select).toBeInViewport(whole);
    await expect(page.getByRole("button", { name: "Close", exact: true })).toBeInViewport(whole);
    expect(await select.evaluate((el) => el.parentElement!.scrollWidth - el.parentElement!.clientWidth)).toBe(0);
});

test("a pin marked unread has a visible dot", async ({ page }) => {
    const pin = row(page, "ingrid");
    await pin.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Mark as unread" }).click();
    const dot = pin.getByRole("img", { name: "Marked unread" });
    await expect(dot).toBeVisible();
    expect((await dot.boundingBox())?.width).toBeGreaterThanOrEqual(10);
});

test("a group run starts again after the unread line", async ({ page }) => {
    await row(page, "studio").click();
    const boundary = page.getByRole("separator", { name: "New messages" });
    await expect(boundary.locator("..").getByRole("button", { name: "Viktor Rao", exact: true })).toBeVisible();
});
