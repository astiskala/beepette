import { beforeEach, describe, expect, it, vi } from "vitest";
import { Pictures, type PictureStore } from "./pictures.ts";
import { testClient } from "./testing.ts";

const ADDRESS = "mxc://local.example/dana";
let kept: Map<string, Blob>;
let store: PictureStore;
let asked: string[];
let answer: () => Response;
const small = (b: Blob) => b.text().then((t) => new Blob([`small ${t}`]));
const client = testClient((url) => {
    asked.push(new URL(url instanceof Request ? url.url : url).pathname);
    return Promise.resolve(answer());
});

beforeEach(() => {
    kept = new Map();
    asked = [];
    answer = () => new Response("photo");
    store = {
        read: (name) => Promise.resolve(kept.get(name)?.arrayBuffer()),
        write: (name, file) => Promise.resolve(void kept.set(name, file)),
    };
});

describe("profile pictures", () => {
    it("gets one, makes it small and keeps it for next time", async () => {
        const first = new Pictures(store, small);
        first.attach(client);
        expect(await (await first.get(ADDRESS)).text()).toBe("small photo");
        expect(asked).toEqual(["/_matrix/client/v1/media/download/local.example/dana"]);
        // Before the connection is there, the kept one shows.
        expect(await (await new Pictures(store, small).get(ADDRESS)).text()).toBe("small photo");
        expect(asked).toHaveLength(1);
        expect([...kept.keys()].join()).not.toMatch(/dana|local/);
    });
    it("waits for the connection", async () => {
        const pictures = new Pictures(store, small);
        const waiting = pictures.get(ADDRESS);
        await new Promise((r) => setTimeout(r));
        expect(asked).toEqual([]);
        pictures.attach(client);
        expect(await (await waiting).text()).toBe("small photo");
    });
    it("keeps nothing that isn't a picture, and shows one that can't be kept", async () => {
        const broken = new Pictures(store, () => Promise.reject(new Error("not a picture")));
        broken.attach(client);
        await expect(broken.get(ADDRESS)).rejects.toThrow();
        expect(kept.size).toBe(0);
        vi.spyOn(store, "write").mockRejectedValue(new Error("full"));
        const pictures = new Pictures(store, small);
        pictures.attach(client);
        expect(await (await pictures.get(ADDRESS)).text()).toBe("small photo");
    });
});
