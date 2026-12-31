import { expect, test, type Page } from "@playwright/test";
import { settled } from "../browsers.ts";
import { PROXY_PORT, SYNAPSE } from "../servers.ts";
import { startProxy, type Asked, type Proxy } from "./proxy.ts";
import { bridged, createWorld, isBroken, received, until, type World } from "./world.ts";

test.describe.configure({ mode: "serial" });

let world: World;
let proxy: Proxy;
let page: Page;
/** Everything the bridges were asked to do, not what was only read. */
let asked: Asked[] = [];
/** How the next request for a group ends. */
let next: "make" | "lose the answer" | "refuse" = "make";
const problems: string[] = [];

const form = () => page.getByRole("dialog", { name: "New group" });
const create = () => form().getByRole("button", { name: "Create group" });

/** Plays the bridges of WhatsApp, which takes groups, and Signal, which only finds numbers. LinkedIn has none. */
async function bridge(request: Asked): Promise<{ status?: number; body: unknown } | undefined> {
    const { method, path, bridge: name } = request;
    if (method === "POST") asked.push(request);
    const someone = { id: "5", name: "Priya", identifiers: ["tel:+15550105"] };
    if (name !== "whatsapp" && name !== "signal") return { status: 404, body: { errcode: "M_UNRECOGNIZED" } };
    if (path === "capabilities") {
        const people = { create_dm: true, lookup_phone: true, contact_list: name === "whatsapp" };
        const group = { name: { allowed: true, max_length: 100 }, participants: { allowed: true, min_length: 1 } };
        return { body: { resolve_identifier: people, group_creation: name === "whatsapp" ? { group } : {} } };
    }
    if (path === "logins") return { body: { login_ids: [`${name}-login`] } };
    if (path === "contacts") await slow;
    if (path === "contacts") return { body: { contacts: [someone] } };
    if (path === "resolve_identifier/+15550105") return { body: someone };
    if (path === "create_dm/5") {
        return { body: { dm_room_mxid: await bridged(world, { name: "Priya", network: "Signal" }) } };
    }
    if (path !== "create_group/group") return { status: 404, body: { errcode: "M_NOT_FOUND" } };
    if (next === "refuse") return { status: 403, body: { errcode: "M_FORBIDDEN", error: "No" } };
    const title = (request.body as { name: { name: string } }).name.name;
    const mxid = await bridged(world, { name: title, network: "WhatsApp", kind: "group" });
    return next === "lose the answer" ? undefined : { body: { mxid, failed_participants: { 5: { reason: "x" } } } };
}

/** While set, the contacts of every network wait for it. */
let slow: Promise<undefined> | undefined;

/** Fills in the form for a group with Priya. */
const fill = async (name: string) => {
    asked = [];
    await page.getByRole("button", { name: "New chat", exact: true }).click();
    await page.getByRole("button", { name: "New group" }).click();
    await form().getByLabel("Group name").fill(name);
    await form().getByRole("checkbox", { name: /Priya/ }).check();
};

test.beforeAll(async ({ browser }) => {
    proxy = startProxy(SYNAPSE, PROXY_PORT);
    proxy.bridge = bridge;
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
    await expect(page.getByText("Up to date")).toBeVisible({ timeout: 30_000 });
});
test.afterAll(async () => {
    await page.close();
    proxy.close();
    for (const c of [world.owner, world.friend, world.bridge]) c.stopClient();
});
test.afterEach(() => expect(problems).toEqual([]));

test("asks no bridge before the browser is verified", async () => {
    await page.getByRole("button", { name: "New chat", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "New chat" });
    await expect(dialog).toContainText("Only existing chats are available right now.");
    await expect(dialog.getByRole("button", { name: "New group" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Verify" }).click();
    await page.getByLabel("Recovery key").fill(world.recoveryKey);
    await page.getByRole("dialog").getByRole("button", { name: "Verify", exact: true }).click();
    await page.locator(`[data-chat="${world.chats.basic}"]`).click();
    await expect(page.getByRole("textbox", { name: /^Message / })).toBeEnabled({ timeout: 30_000 });
});

test("keeps the size of its window while a slow network gives its people", async () => {
    const { promise, resolve: answer } = Promise.withResolvers<undefined>();
    slow = promise;
    await page.getByRole("button", { name: "New chat", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "New chat" });
    await expect(dialog.getByText("Loading people", { exact: true })).toBeVisible();
    await settled(page);
    const before = await dialog.boundingBox();
    // Quick networks show without the slow one after two seconds.
    await expect(dialog.getByText("Loading people on WhatsApp")).toBeVisible();
    expect(await dialog.boundingBox()).toEqual(before);
    answer(undefined);
    slow = undefined;
    await expect(dialog.getByRole("button", { name: /Priya.*WhatsApp/ })).toBeVisible();
    expect(await dialog.boundingBox()).toEqual(before);
    await page.keyboard.press("Escape");
});

test("looks up a number and starts a chat that can be written in", async () => {
    asked = [];
    await page.getByRole("button", { name: "New chat", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "New chat" });
    await expect(dialog).toContainText("On LinkedIn");
    await dialog.getByRole("searchbox").fill("+1 555 0105");
    await dialog.getByRole("button", { name: /on Signal$/ }).click();
    await dialog.getByRole("button", { name: /Priya.*Signal/ }).click();
    const box = page.getByRole("textbox", { name: "Message Priya on Signal" });
    await box.fill("Hello Priya");
    await box.press("Control+Enter");
    expect(asked.map((a) => [a.bridge, a.path, a.login])).toEqual([["signal", "create_dm/5", "signal-login"]]);
    const id = (await page.locator("[data-chat]", { hasText: "Priya" }).first().getAttribute("data-chat")) ?? "";
    await until("the message", () => received(world, id).some((m) => m.text === "Hello Priya"));
});

test("creates a group once, opens it, and says who was left out", async () => {
    await fill("Harbour trip");
    await create().click();
    await expect(page.getByRole("textbox", { name: "Message Harbour trip on WhatsApp" })).toBeVisible();
    await expect(page.getByText("Not added: Priya.")).toBeVisible();
    expect(asked).toEqual([
        {
            method: "POST",
            bridge: "whatsapp",
            path: "create_group/group",
            login: "whatsapp-login",
            body: { participants: ["5"], name: { name: "Harbour trip" } },
        },
    ]);
});

test("lets a refused group be changed and tried again", async () => {
    next = "refuse";
    await fill("Book club");
    await create().click();
    await expect(form().getByRole("alert")).toHaveText("The network didn't allow it.");
    await expect(create()).toBeEnabled();
    await form().getByRole("button", { name: "Cancel" }).click();
});

test("never asks for a group again by itself when the answer is lost", async () => {
    next = "lose the answer";
    await fill("Choir");
    let left = 0;
    page.on("request", (r) => void (left += Number(r.url().includes("/create_group/"))));
    await create().click();
    await expect(form().getByRole("alert")).toContainText("may already exist", { timeout: 30_000 });
    await expect(create()).toBeDisabled();
    await form().getByRole("button", { name: "Cancel" }).click();
    expect([left, asked.length]).toEqual([1, 1]);
    await expect(page.locator("[data-chat]", { hasText: "Choir" })).toHaveCount(1);
});
