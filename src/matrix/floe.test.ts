import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { beforeAll, describe, expect, it } from "vitest";
import { unlockFloe } from "./floe.ts";
import { lockFloe } from "./testing.ts";

const HEADER = 74;
const SEGMENT = 4096;
const hex = async (data: Uint8Array<ArrayBuffer>) =>
    Buffer.from(await crypto.subtle.digest("SHA-256", data)).toString("hex");
const bytes = (b: Uint8Array) => new Uint8Array(b);
let vector: Uint8Array<ArrayBuffer>;

beforeAll(async () => {
    // Snowflake Labs’ go_GCM256_IV256_4K_ct.txt decoded from hex. See fixtures/LICENSE.
    vector = bytes(await readFile(new URL("./fixtures/floe-4k.bin", import.meta.url)));
});

describe("files locked with FLOE", () => {
    it("unlocks the official test vector", async () => {
        const aad = new TextEncoder().encode("This is AAD");
        const plain = await unlockFloe(new Uint8Array(32), vector.slice(0, HEADER), vector.slice(HEADER), aad);
        expect(plain).toHaveLength(8131);
        expect(await hex(plain)).toBe("2419a21391bae25923ab150e896c054f4d5fe9557738b76599be2fd337e26bfe");
    });
    it.each([0, 1, SEGMENT - 32, SEGMENT - 31, 3_000_000])("unlocks %i bytes", async (size) => {
        const plain = randomBytes(size);
        const { key, header, body } = lockFloe(plain);
        expect(Buffer.from(await unlockFloe(key, header, body)).equals(plain)).toBe(true);
    });
    it("refuses anything changed, cut short, reordered or added", async () => {
        const { key, header, body } = lockFloe(randomBytes(10_000));
        const refused = (k: typeof key, h: typeof key, b: typeof key) => expect(unlockFloe(k, h, b)).rejects.toThrow();
        const flip = (b: typeof key, at: number) => b.map((x, i) => (i === at ? x ^ 1 : x));
        for (const at of [0, 5, 20, 4095, 4096, 5000, body.length - 1]) await refused(key, header, flip(body, at));
        for (const at of [0, 5, 9, 12, 50, 73]) await refused(key, flip(header, at), body);
        await refused(flip(key, 3), header, body);
        await refused(key, header.slice(1), body);
        await refused(key.slice(1), header, body);
        for (const end of [0, 3, 4096, 8192, body.length - 1]) await refused(key, header, body.slice(0, end));
        const [a, b, rest] = [body.slice(0, 4096), body.slice(4096, 8192), body.slice(8192)];
        await refused(key, header, bytes(Buffer.concat([b, a, rest])));
        await refused(key, header, bytes(Buffer.concat([body, rest])));
    });
});
