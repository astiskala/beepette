import { expect, test } from "@playwright/test";

/** The plan's targets, with 1,000 invented chats. A computer that is busy with other tests makes these meaningless. */
test.describe.configure({ mode: "serial" });
test.skip(({ browserName }) => browserName !== "chromium", "Measured in Chrome");
test.beforeEach(({ page }) => page.goto("/?demo"));

/** The value that 95 in 100 stay under. */
const most = (times: number[]) => [...times].sort((a, b) => a - b)[Math.floor(times.length * 0.95)] ?? Infinity;

test("switches chats in under 100 ms", async ({ page }, info) => {
    await expect(page.locator("[data-chat]").first()).toBeVisible();
    const times = await page.evaluate(async () => {
        const frame = () => new Promise((r) => requestAnimationFrame(r));
        const rows = () => [...document.querySelectorAll<HTMLElement>("[data-chat]")];
        const out: number[] = [];
        for (let i = 0; i < 100; i++) {
            const row = rows()[i % 10];
            const before = document.querySelector("[role=log] [data-msg]")?.getAttribute("data-msg");
            const start = performance.now();
            row?.click();
            do await frame();
            while (document.querySelector("[role=log] [data-msg]")?.getAttribute("data-msg") === before);
            // The frame after it shows is on screen.
            await frame();
            out.push(performance.now() - start);
            await new Promise((r) => setTimeout(r, 30));
        }
        return out;
    });
    info.annotations.push({ type: "95% under, ms", description: most(times).toFixed(0) });
    expect(most(times)).toBeLessThan(100);
});

test("shows each key in under 50 ms", async ({ page }, info) => {
    await page.locator('[data-chat="studio"]').click();
    await page.getByRole("textbox", { name: /^Message / }).focus();
    await page.evaluate(() => {
        const times: number[] = [];
        Object.assign(window, { times });
        addEventListener(
            "keydown",
            (e) => {
                requestAnimationFrame(() => {
                    const seen = new MessageChannel();
                    seen.port1.onmessage = () => times.push(performance.now() - e.timeStamp);
                    seen.port2.postMessage(0);
                });
            },
            true,
        );
    });
    await page.keyboard.type("The van is booked, **bring** the crates @Gre and the tape. ".repeat(4), { delay: 15 });
    const times = await page.evaluate(() => (window as unknown as { times: number[] }).times);
    info.annotations.push({ type: "95% under, ms", description: most(times).toFixed(0) });
    expect(times.length).toBeGreaterThan(200);
    expect(most(times)).toBeLessThan(50);
});

/** Counts the addresses of files that the page holds, from before it starts. */
const countAddresses = () => {
    const held = new Set<string>();
    Object.assign(window, { held });
    const [make, free] = [URL.createObjectURL.bind(URL), URL.revokeObjectURL.bind(URL)];
    URL.createObjectURL = (from: Blob) => {
        const url = make(from);
        held.add(url);
        return url;
    };
    URL.revokeObjectURL = (url) => {
        held.delete(url);
        free(url);
    };
};

test("gives memory back after reading far back in a chat", async ({ page }, info) => {
    await page.addInitScript(countAddresses);
    await page.reload();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Performance.enable");
    const log = page.getByRole("log");
    /** Reads a chat with pictures to its beginning, and goes to a short one. */
    const round = async () => {
        await page.locator('[data-chat="studio"]').click();
        await expect(async () => {
            await log.evaluate((el) => (el.scrollTop = 0));
            await expect(log.getByText("Start of this chat")).toBeVisible({ timeout: 100 });
        }).toPass();
        const messages = await log.locator("[data-msg]").count();
        await page.locator('[data-chat="merged-nadia"]').click();
        await expect.poll(() => log.locator("[data-msg]").count()).toBeLessThan(messages);
        await cdp.send("HeapProfiler.collectGarbage");
        const { metrics } = await cdp.send("Performance.getMetrics");
        const get = (name: string) => metrics.find((m) => m.name === name)?.value ?? Infinity;
        const files = await page.evaluate(() => (window as unknown as { held: Set<string> }).held.size);
        return {
            rows: messages,
            mb: get("JSHeapUsedSize") / 1_048_576,
            nodes: get("Nodes"),
            listeners: get("JSEventListeners"),
            files,
        };
    };
    await round();
    const early = await round();
    for (let i = 0; i < 6; i++) await round();
    const late = await round();
    info.annotations.push({ type: "Before and after", description: JSON.stringify([early, late]) });
    expect(late.mb - early.mb).toBeLessThan(2);
    expect(late.nodes - early.nodes).toBeLessThan(200);
    expect(late.listeners - early.listeners).toBeLessThan(50);
    expect(late.files).toBe(early.files);
});

test("keeps its memory after 1,500 chat switches", async ({ page }, info) => {
    const cdp = await page.context().newCDPSession(page);
    const used = async () => {
        await cdp.send("HeapProfiler.collectGarbage");
        const { usedSize } = await cdp.send("Runtime.getHeapUsage");
        return usedSize / 1_048_576;
    };
    const work = (rounds: number) =>
        page.evaluate(async (rounds) => {
            for (let i = 0; i < rounds; i++) {
                const rows = document.querySelectorAll<HTMLElement>("[data-chat]");
                rows[i % rows.length]?.click();
                await new Promise((r) => requestAnimationFrame(r));
            }
        }, rounds);
    await work(150);
    const early = await used();
    await work(1500);
    const late = await used();
    info.annotations.push({ type: "MB before and after", description: `${early.toFixed(1)}, ${late.toFixed(1)}` });
    expect(late).toBeLessThan(600);
    expect(late - early).toBeLessThan(10);
});
