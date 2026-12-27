/** @file Pictures of people and chats, made small and kept encrypted. */

import type { MatrixClient } from "matrix-js-sdk";
import { download } from "./media.ts";

/** Where pictures are kept between visits. */
export interface PictureStore {
    /** Resolves with a picture kept before, or nothing. */
    read(name: string): Promise<ArrayBuffer | undefined>;
    /** Keeps a picture under this name. */
    write(name: string, picture: Blob): Promise<void>;
}

/** Keeps nothing. For tests. */
const NOWHERE: PictureStore = { read: () => Promise.resolve(undefined), write: () => Promise.resolve() };
/** The width and height of a kept picture in pixels. Enough for the largest place it shows, on a sharp screen. */
const SIZE = 128;
/** The largest picture to download, in bytes. Far more than any picture of a person needs. */
const BIGGEST = 15e6;

/**
 * Cuts a picture to a square and makes it small. Beeper's server only has the full size, up to a megabyte. Drawing it
 * again also leaves out anything that isn't a picture.
 */
async function shrink(picture: Blob): Promise<Blob> {
    const full = await createImageBitmap(picture);
    const side = Math.min(full.width, full.height);
    const canvas = new OffscreenCanvas(SIZE, SIZE);
    const g = canvas.getContext("2d");
    if (!g) throw new Error("This browser can't draw pictures.");
    g.imageSmoothingQuality = "high";
    g.drawImage(full, (full.width - side) / 2, (full.height - side) / 2, side, side, 0, 0, SIZE, SIZE);
    full.close();
    return canvas.convertToBlob({ type: "image/webp", quality: 0.85 });
}

/** The name a picture is kept under. Record names are not encrypted, so they don't say whose picture it is. */
async function nameFor(address: string): Promise<string> {
    const sum = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(address)));
    return Array.from(sum, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Pictures of people and chats, kept small and encrypted in this browser. */
export class Pictures {
    /** Hands over the client to everyone who waits for it. */
    private connect: (client: MatrixClient) => void = () => undefined;
    private readonly client = new Promise<MatrixClient>((r) => (this.connect = r));

    constructor(
        private readonly store: PictureStore = NOWHERE,
        private readonly small: (picture: Blob) => Promise<Blob> = shrink,
    ) {}

    /** Gives the client to download with. Requests made earlier wait for it. */
    attach(client: MatrixClient): void {
        this.connect(client);
    }

    /** Gives a profile picture from storage, or downloads and keeps it. */
    async get(address: string): Promise<Blob> {
        const name = await nameFor(address);
        const kept = await this.store.read(name).catch(() => undefined);
        if (kept) return new Blob([kept], { type: "image/webp" });
        const picture = await this.small(await download(await this.client, address, { limit: BIGGEST }));
        await this.store.write(name, picture).catch(() => undefined);
        return picture;
    }
}
