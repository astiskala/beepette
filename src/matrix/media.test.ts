import { access } from "node:fs/promises";
import { createRequire } from "node:module";
import { initAsync } from "@matrix-org/matrix-sdk-crypto-wasm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Json } from "../beeper/formats.ts";
import { newGuard } from "./guard.ts";
import { fileContent, load, upload } from "./media.ts";
import { TooBig } from "../source/source.ts";
import { floeFile, testClient } from "./testing.ts";

/** Stands in for the media server: keeps what is uploaded and hands it back. */
let stored: Uint8Array<ArrayBuffer>;
let asked: string[];
const client = testClient(async (url, init) => {
    asked.push(new URL(url instanceof Request ? url.url : url).pathname);
    if (init?.method !== "POST") return new Response(stored);
    stored = new Uint8Array(await new Response(init.body).arrayBuffer());
    return Response.json({ content_uri: "mxc://beeper.local/abc" });
});
const words = new TextEncoder().encode("secret plan");
const to = (encrypt: boolean) => ({ guard: newGuard(), encrypt, stop: () => undefined });
const locked = async () => (await upload(client, words.buffer, "text/plain", to(true))).file as Json;

/** The encryption library's own memory, which grows but never shrinks. */
let library: WebAssembly.Memory;

beforeAll(async () => {
    const start = vi.spyOn(WebAssembly, "instantiate");
    const wasm = createRequire(import.meta.url).resolve("@matrix-org/matrix-sdk-crypto-wasm");
    await access(wasm);
    await initAsync();
    const made = (await start.mock.results[0]?.value) as WebAssembly.WebAssemblyInstantiatedSource;
    library = made.instance.exports.memory as WebAssembly.Memory;
});
beforeEach(() => {
    asked = [];
    vi.restoreAllMocks();
});

describe("files", () => {
    it("locks a file before it leaves, and unlocks it again", async () => {
        const file = await locked();
        expect(new TextDecoder().decode(stored)).not.toContain("secret");
        const back = await load(client, { file, info: { mimetype: "image/png" } }, "file");
        expect([await back.text(), back.type]).toEqual(["secret plan", "image/png"]);
        expect(asked).toEqual(["/_matrix/media/v3/upload", "/_matrix/client/v1/media/download/beeper.local/abc"]);
    });
    it("needs no more memory for many files than for one", async () => {
        const big = new Uint8Array(4_000_000);
        const once = async () => {
            const { file } = await upload(client, big.buffer, "image/png", to(true));
            expect((await load(client, { file }, "file")).size).toBe(big.length);
        };
        await once();
        const before = library.buffer.byteLength;
        for (let i = 0; i < 12; i++) await once();
        expect(library.buffer.byteLength).toBe(before);
    });
    it("opens the picture of a link, locked or not, only if it is one", async () => {
        const file = await locked();
        const link = (more: Json) => ({ "com.beeper.linkpreviews": [{ "og:image:type": "image/png", ...more }] });
        const get = (content: Json, i = 0) => load(client, content, { link: i });
        const back = await get(link({ "beeper:image:encryption": file }));
        expect([await back.text(), back.type]).toEqual(["secret plan", "image/png"]);
        stored = words;
        expect(await (await get(link({ "og:image": "mxc://a/b" }))).text()).toBe("secret plan");
        expect((await get(link({ "og:image": "mxc://a/b", "og:image:type": "text/html" }))).type).toBe("image/jpeg");
        await expect(get(link({ "og:image": "https://tracker.example/x.png" }))).rejects.toThrow("doesn't say where");
        await expect(get({}, 3)).rejects.toThrow("doesn't say where");
    });
    it("refuses a file that was changed, or that has no hash to check", async () => {
        const file = await locked();
        await expect(load(client, { file: { ...file, hashes: {} } }, "file")).rejects.toThrow("no integrity hash");
        await expect(load(client, { file: { ...file, key: {} } }, "file")).rejects.toThrow("unreadable encryption");
        stored[0] = (stored[0] ?? 0) ^ 1;
        await expect(load(client, { file }, "file")).rejects.toThrow("damaged");
    });
    it("opens Beeper's other kind of locked file, with or without a hash, and refuses a wrong hash", async () => {
        const { key, header, body, sha256 } = floeFile("hello from afar");
        stored = body;
        const file = { v: "com.beeper.floe.v1", url: "mxc://a/b", floe_key: key, floe_header: header };
        const info = { mimetype: "image/png" };
        const back = await load(client, { file, info }, "file");
        expect([await back.text(), back.type]).toEqual(["hello from afar", "image/png"]);
        const withHash = (hash: string) => load(client, { file: { ...file, hashes: { sha256: hash } }, info }, "file");
        expect(await (await withHash(sha256)).text()).toBe("hello from afar");
        await expect(withHash("A".repeat(43))).rejects.toThrow("damaged");
        stored = body.map((x, i) => (i === 20 ? x ^ 1 : x));
        await expect(load(client, { file, info }, "file")).rejects.toThrow("damaged");
        await expect(load(client, { file: { ...file, floe_key: "%" }, info }, "file")).rejects.toThrow("unreadable");
    });
    it("never shows a page or a script as something the page may open", async () => {
        await upload(client, words.buffer, "text/plain", to(false));
        const typeOf = async (mimetype: string) =>
            (await load(client, { url: "mxc://a/b", info: { mimetype } }, "file")).type;
        expect(await Promise.all(["text/html", "image/svg+xml", "image/png; x=1", "video/mp4"].map(typeOf))).toEqual([
            "application/octet-stream",
            "application/octet-stream",
            "image/png",
            "video/mp4",
        ]);
        const small = { info: { thumbnail_url: "mxc://a/t", thumbnail_info: { mimetype: "text/html" } } };
        expect((await load(client, small, "preview")).type).toBe("image/jpeg");
    });
    it("stops a file that is bigger than it may be, whatever it claims, and doesn't take in the rest", async () => {
        let given = 0;
        const endless = () =>
            new ReadableStream<Uint8Array>({
                pull(c) {
                    given += 1000;
                    c.enqueue(new Uint8Array(1000));
                },
            });
        const from = testClient(() => Promise.resolve(new Response(endless(), { headers: { "Content-Length": "5" } })));
        for (const part of ["file", "preview"] as const) {
            given = 0;
            const content = { url: "mxc://a/b", info: { size: 5, thumbnail_url: "mxc://a/t" } };
            await expect(load(from, content, part, { limit: 10_000 })).rejects.toBeInstanceOf(TooBig);
            expect(given).toBeLessThan(20_000);
        }
    });
    it("stops when nobody waits for the file any more", async () => {
        const gone = new AbortController();
        const never = testClient(
            (_url, init) =>
                new Promise((_r, no) => init?.signal?.addEventListener("abort", () => no(new Error("aborted")))),
        );
        const result = load(never, { url: "mxc://a/b" }, "file", { signal: gone.signal });
        gone.abort();
        await expect(result).rejects.toThrow();
    });
    it("asks only for addresses on the media server", async () => {
        for (const url of ["https://evil.example/x", "mxc://a/b/../../c", "mxc://a", ""]) {
            await expect(load(client, { url }, "file")).rejects.toThrow("doesn't say where");
        }
        expect(asked).toEqual([]);
    });
});

describe("a file that doesn't arrive", () => {
    const broken = (answer: () => Promise<Response>) =>
        load(testClient(answer), { url: "mxc://beeper.local/abc" }, "file");

    it("says so in plain words, without an address", async () => {
        await expect(broken(() => Promise.reject(new TypeError("Failed to fetch")))).rejects.toThrow(
            /^Couldn't get this file\. Check your connection, then try again\.$/,
        );
        await expect(
            broken(() => Promise.resolve(Response.json({ errcode: "M_NOT_FOUND" }, { status: 404 }))),
        ).rejects.toThrow(/^Beeper no longer has this file\.$/);
        await expect(
            broken(() => Promise.resolve(Response.json({ errcode: "M_UNKNOWN" }, { status: 500 }))),
        ).rejects.toThrow(/^Couldn't get this file\. Beeper answered with an error\. Try again\.$/);
    });
});

describe("the message that carries a file", () => {
    it("keeps the name beside a caption, and describes the file", () => {
        const photo = { kind: "image", name: "a.png", mime: "image/png", bytes: 5, width: 2, height: 3 } as const;
        expect(fileContent(photo, "us", { url: "mxc://a/b" })).toEqual({
            msgtype: "m.image",
            body: "us",
            filename: "a.png",
            info: { mimetype: "image/png", size: 5, w: 2, h: 3 },
            url: "mxc://a/b",
        });
        expect(fileContent({ kind: "file", name: "a.pdf", mime: "application/pdf" }, "", {})).toMatchObject({
            msgtype: "m.file",
            body: "a.pdf",
        });
    });
    it("marks a clip that plays as a GIF, and no other video", () => {
        const clip = { kind: "video", name: "hi.mp4", mime: "video/mp4" } as const;
        expect(fileContent({ ...clip, loops: true }, "", {})).toMatchObject({
            msgtype: "m.video",
            info: { mimetype: "video/mp4", "fi.mau.gif": true },
        });
        expect(fileContent(clip, "", {}).info).not.toHaveProperty("fi.mau.gif");
    });
    it("marks a voice message as one, with its shape and length", () => {
        const voice = {
            kind: "voice",
            name: "v.ogg",
            mime: "audio/ogg",
            seconds: 1.2345,
            levels: [0, 0.5, 2],
        } as const;
        expect(fileContent({ ...voice, levels: [...voice.levels] }, "", {})).toMatchObject({
            msgtype: "m.audio",
            info: { duration: 1235 },
            "org.matrix.msc3245.voice": {},
            "org.matrix.msc1767.audio": { duration: 1235, waveform: [0, 512, 1024] },
        });
    });
});
