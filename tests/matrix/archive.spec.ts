import { expect, test, type Page } from "@playwright/test";
import { PROXY_PORT, SYNAPSE } from "../servers.ts";
import { startProxy, type Proxy } from "./proxy.ts";
import { createWorld, isBroken, roomData, say, until, type World } from "./world.ts";

test.describe.configure({ mode: "serial" });

let world: World;
let proxy: Proxy;
let page: Page;
const problems: string[] = [];
const row = (id: string) => page.locator(`[data-chat="${id}"]`);
const live = () => expect(page.getByText("Up to date")).toBeVisible({ timeout: 30_000 });
const done = (id: string) => roomData(world, id, "com.beeper.inbox.done");

test.beforeAll(async ({ browser }) => {
    proxy = startProxy(SYNAPSE, PROXY_PORT);
    world = await createWorld();
    page = await (await browser.newContext()).newPage();
    page.on("pageerror", (e) => !isBroken(e.message) && problems.push(e.message));
    page.on("console", (m) => {
        if (m.type() === "error" && !isBroken(m.text())) problems.push(m.text());
    });
    await page.goto("/");
    await page.getByLabel("Username or email").fill(world.user);
    await page.getByLabel("Password").fill(world.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await live();
    await page.getByRole("button", { name: "Verify" }).click();
    await page.getByLabel("Recovery key").fill(world.recoveryKey);
    await page.getByRole("dialog").getByRole("button", { name: "Verify" }).click();
    await row(world.chats.basic).click();
    await expect(page.getByRole("textbox", { name: /^Message / })).toBeEnabled({ timeout: 30_000 });
});
test.afterAll(async () => {
    await page.close();
    proxy.close();
    for (const c of [world.owner, world.friend, world.bridge]) c.stopClient();
});
test.afterEach(() => expect(problems).toEqual([]));

test("a chat answered on another device is archived in the account, and a new message brings it back", async () => {
    const { basic, merged } = world.chats;
    await say(world.owner, basic, "On my way");
    await expect(row(basic)).toContainText("On my way");
    // Let the settings of the old page be saved before they are changed under it.
    await page.goto("about:blank");
    await page.goto("/");
    await live();
    // A wait that is too short to be offered, so that the test needn't take ten minutes.
    await page.evaluate(() => {
        const saved = JSON.parse(localStorage.getItem("beepette-ui") ?? "{}") as object;
        localStorage.setItem("beepette-ui", JSON.stringify({ ...saved, archiveAnswered: 2000 }));
    });
    await page.reload();
    await live();
    await until("the archive marker", () => typeof done(basic).at_order === "number", 30_000);
    await expect(row(basic)).toHaveCount(0);
    // The friend had the last word there.
    await expect(row(merged)).toBeVisible();
    expect(done(world.chats.whatsapp)).toEqual({});

    await say(world.friend, basic, "Take your time");
    await expect(row(basic)).toContainText("Take your time");
});

test("a chat that the person moves back stays, after a reload too", async () => {
    const { basic } = world.chats;
    await row(basic).click();
    await say(world.owner, basic, "See you there");
    await expect(row(basic)).toContainText("See you there");
    await page.reload();
    await live();
    await expect(row(basic)).toHaveCount(0, { timeout: 30_000 });
    await until("the archive marker", () => typeof done(basic).at_order === "number");

    await page.getByRole("button", { name: "Archive", exact: true }).click();
    await row(basic).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Move to inbox" }).click();
    await until("no archive marker", () => Object.keys(done(basic)).length === 0);
    await page.reload();
    await live();
    await expect(row(basic)).toBeVisible();
    // Longer than it takes to archive one.
    await page.waitForTimeout(8_000);
    await expect(row(basic)).toBeVisible();
    expect(done(basic)).toEqual({});
});
