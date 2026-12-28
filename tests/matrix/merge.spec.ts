import { expect, test, type Page } from "@playwright/test";
import { PROXY_PORT, SYNAPSE } from "../servers.ts";
import { startProxy, type Proxy } from "./proxy.ts";
import { createWorld, received, until, type World, isBroken } from "./world.ts";

test.describe.configure({ mode: "serial" });

let world: World;
let proxy: Proxy;
let page: Page;
const problems: string[] = [];

const row = (id: string) => page.locator(`[data-chat="${id}"]`);
const details = () => page.getByRole("complementary", { name: "Details" });
const composer = () => page.getByRole("textbox", { name: /^Message / });
const undo = () => page.getByRole("button", { name: "Undo" }).click();

/** A merged chat as another app sees it on this account, with the raw record of each chat in it. */
interface Union {
    id: string;
    name: string;
    children: Record<string, Record<string, unknown> | undefined>;
}
const unions = (): Union[] =>
    world.owner
        .getRooms()
        .filter((r) => r.getMyMembership() === "join" && r.getType() === "com.beeper.union")
        .map((r) => ({
            id: r.roomId,
            name: r.name,
            children: Object.fromEntries(
                (
                    r
                        .getLiveTimeline()
                        .getState("f" as never)
                        ?.getStateEvents("m.space.child") ?? []
                ).map((e) => [e.getStateKey() ?? "", e.getContent()]),
            ),
        }));
const child = (union: string, chat: string) => unions().find((u) => u.id === union)?.children[chat];
/** The room shows up a moment before its contents do. */
const madeUnion = (what: string) => until(what, () => unions().find((u) => Object.keys(u.children).length > 1));
const setChild = (union: string, chat: string, content: object) =>
    world.owner.sendStateEvent(union, "m.space.child" as never, content as never, chat);
const pick = async (search: string) => {
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("searchbox", { name: "Find a chat" }).fill(search);
    await dialog.getByRole("checkbox").first().check();
};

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
    await expect(page.getByText("Up to date")).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Verify" }).click();
    await page.getByLabel("Recovery key").fill(world.recoveryKey);
    await page.getByRole("dialog").getByRole("button", { name: "Verify", exact: true }).click();
    await row(world.chats.merged).click();
    await expect(page.locator("#route")).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Details" }).click();
});
test.afterAll(async () => {
    await page.close();
    proxy.close();
    for (const c of [world.owner, world.friend, world.bridge]) c.stopClient();
});
test.afterEach(() => expect(problems).toEqual([]));

test("adds a chat and takes it out, as another app sees it", async () => {
    const { merged, basic } = world.chats;
    await details().getByRole("button", { name: "Add a chat" }).click();
    await pick("Farid");
    await page.getByRole("dialog").getByRole("button", { name: "Add", exact: true }).click();
    await expect(row(basic)).toHaveCount(0);
    await until("the chat to be added", () => child(merged, basic)?.via);
    expect(child(merged, basic)).toEqual({ via: ["localhost"] });

    await details()
        .getByRole("button", { name: /^Take out Farid/ })
        .click();
    await expect(row(basic)).toBeVisible();
    await until("the chat to be taken out", () => child(merged, basic) && !child(merged, basic)?.via);
    await undo();
    await expect(row(basic)).toHaveCount(0);
    await until("the chat to be back", () => child(merged, basic)?.via);
});

test("follows another app, and keeps what it doesn't know", async () => {
    const { merged, basic } = world.chats;
    await setChild(merged, basic, {});
    await expect(row(basic)).toBeVisible();
    await setChild(merged, basic, { via: ["localhost"], "org.example.later": 1 });
    await expect(row(basic)).toHaveCount(0);
    await details()
        .getByRole("button", { name: /^Take out Farid/ })
        .click();
    await expect(row(basic)).toBeVisible();
    await until("the chat to be taken out", () => !child(merged, basic)?.via);
    expect(child(merged, basic)).toEqual({ "org.example.later": 1 });
});

test("splits, brings it back, and splits again, without leaving a chat", async () => {
    const { merged, whatsapp, signal, basic } = world.chats;
    const type = "com.beeper.favourites_order" as never;
    const saved = () => world.owner.getAccountData(type)?.getContent<{ Inbox?: string[] }>().Inbox ?? [];
    const order = (...ids: string[]) => saved().filter((id) => ids.includes(id));
    await world.owner.setAccountData(type, { Inbox: [merged, basic] } as never);
    for (const id of [basic, merged]) {
        await row(id).click();
        await page.keyboard.press("p");
        await expect(page.getByRole("group", { name: "Pinned" }).locator(`[data-chat="${id}"]`)).toBeVisible();
    }
    // A pin that isn't confirmed yet shows last, and a split keeps the order that shows.
    const pins = page.getByRole("group", { name: "Pinned" }).locator("[data-chat]");
    await expect(pins.first()).toHaveAttribute("data-chat", merged);
    const split = () => details().getByRole("button", { name: "Split into separate chats" }).click();
    await split();
    await expect(row(whatsapp)).toBeVisible();
    await expect(row(signal)).toBeVisible();
    await until("the merged chat to end", () => unions().length === 0);
    await undo();
    const again = await madeUnion("the merged chat to be back");
    expect(again.id).not.toBe(merged);
    expect(again).toMatchObject({ name: "Dana", children: { [whatsapp]: { via: ["localhost"] } } });
    await expect(row(again.id)).toBeVisible();
    // It has a new id, and still comes before the other pin.
    await until("its place among the pins", () => order(again.id, basic)[0] === again.id);
    // A pin that goes moves the others, so the next click waits for it, as a person would.
    for (const id of [basic, again.id]) {
        await row(id).click();
        await page.keyboard.press("p");
        await expect(page.getByRole("group", { name: "Pinned" }).locator(`[data-chat="${id}"]`)).toHaveCount(0);
    }
    await expect(page.getByRole("group", { name: "Pinned" })).toHaveCount(0);
    await split();
    await until("the merged chat to end again", () => unions().length === 0);
    for (const id of [whatsapp, signal]) expect(world.owner.getRoom(id)?.getMyMembership()).toBe("join");
});

test("makes a merged chat, and sends only where the person chose", async () => {
    const { whatsapp, basic } = world.chats;
    await row(whatsapp).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Merge with another chat" }).click();
    await pick("Farid");
    await page.getByRole("dialog").getByLabel("Name").fill("Dana and Farid");
    await page.getByRole("dialog").getByRole("button", { name: "Merge", exact: true }).click();
    const made = await madeUnion("the new merged chat");
    expect(made).toMatchObject({
        name: "Dana and Farid",
        children: { [whatsapp]: { via: ["localhost"] }, [basic]: { via: ["localhost"] } },
    });
    await expect(row(made.id)).toBeVisible();
    await expect(composer()).toBeVisible();
    await page.locator("#route").click();
    await page.getByRole("menuitemradio", { name: "LinkedIn" }).click();
    await composer().fill("Only for LinkedIn");
    await composer().press("Control+Enter");
    await until("the message", () => received(world, basic).some((m) => m.text === "Only for LinkedIn"));
    expect(received(world, whatsapp)).toEqual([]);
});

test("stops at the number the plan allows, and survives a reload", async () => {
    const { signal } = world.chats;
    await row(signal).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Merge with another chat" }).click();
    // The test server doesn't say how many are allowed, which counts as one.
    await expect(page.getByRole("dialog")).toContainText("Your Beeper plan allows one merged chat");
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await page.reload();
    await expect(page.getByText("Up to date")).toBeVisible({ timeout: 30_000 });
    await expect(row(unions()[0]?.id ?? "")).toContainText("Dana and Farid");
    await expect(row(signal)).toBeVisible();
    await expect(row(world.chats.merged)).toHaveCount(0);
});

test("leaves a merged chat in an unfamiliar form alone", async () => {
    const id = unions()[0]?.id ?? "";
    await setChild(id, world.chats.signal, { via: "localhost" });
    await row(id).click();
    await expect(details()).toContainText("has a form Beepette doesn't know");
    await expect(details().getByRole("button", { name: "Split into separate chats" })).toHaveCount(0);
});

test("made no other kind of change to the rooms", () => {
    const rooms = [...proxy.writes].filter(([w]) => /createRoom|\/state\/|leave|forget|invite|join/.test(w));
    const client = "/_matrix/client/v3";
    expect(Object.fromEntries(rooms)).toEqual({
        [`POST ${client}/createRoom`]: 2,
        [`PUT ${client}/rooms/…/state/m.space.child/…`]: 4,
        [`POST ${client}/rooms/…/leave`]: 2,
        [`POST ${client}/rooms/…/forget`]: 2,
    });
});
