/** @file Draws the pictures and makes the sounds of the demo, so that it needs no files. */

/** A drawn landscape, so the demo needs no photo of a real place. */
export async function drawing(): Promise<Blob> {
    const canvas = new OffscreenCanvas(1200, 800);
    const g = canvas.getContext("2d");
    if (!g) throw new Error("This browser can't draw the picture.");
    const layer = (colour: string, points: [number, number][]) => {
        g.fillStyle = colour;
        g.beginPath();
        g.moveTo(0, 800);
        for (const [x, y] of points) g.lineTo(x, y);
        g.lineTo(1200, 800);
        g.fill();
    };
    g.fillStyle = "#f3d9c4";
    g.fillRect(0, 0, 1200, 800);
    layer("#a9b8bd", [
        [0, 420],
        [260, 230],
        [470, 400],
        [760, 180],
        [1200, 430],
    ]);
    layer("#5f7d77", [
        [0, 560],
        [420, 450],
        [900, 540],
        [1200, 470],
    ]);
    layer("#2f4a46", [
        [0, 660],
        [600, 610],
        [1200, 680],
    ]);
    g.fillStyle = "#6b2f3a";
    g.fillRect(520, 500, 190, 130);
    g.beginPath();
    g.moveTo(495, 505);
    g.lineTo(615, 415);
    g.lineTo(735, 505);
    g.fill();
    g.fillStyle = "#f7d98a";
    g.fillRect(560, 545, 40, 40);
    g.fillRect(630, 545, 40, 40);
    return canvas.convertToBlob({ type: "image/png" });
}

/** A quiet tone as a WAV file. */
export function tone(seconds: number): Blob {
    const rate = 8000;
    const count = Math.floor(seconds * rate);
    const view = new DataView(new ArrayBuffer(44 + count));
    const word = (at: number, text: string) => {
        for (const [i, c] of new TextEncoder().encode(text).entries()) view.setUint8(at + i, c);
    };
    word(0, "RIFF");
    view.setUint32(4, 36 + count, true);
    word(8, "WAVEfmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, rate, true);
    view.setUint32(28, rate, true);
    view.setUint16(32, 1, true);
    view.setUint16(34, 8, true);
    word(36, "data");
    view.setUint32(40, count, true);
    for (let i = 0; i < count; i++) view.setUint8(44 + i, 128 + 20 * Math.sin((i / rate) * 440 * 2 * Math.PI));
    return new Blob([view], { type: "audio/wav" });
}

/** A plain figure on a colour, in place of a photo of anyone. */
export function portrait(hue: number): Promise<Blob> {
    const canvas = new OffscreenCanvas(128, 128);
    const g = canvas.getContext("2d");
    if (!g) throw new Error("This browser can't draw the picture.");
    const disc = (x: number, y: number, r: number, colour: string) => {
        g.fillStyle = colour;
        g.beginPath();
        g.arc(x, y, r, 0, 2 * Math.PI);
        g.fill();
    };
    g.fillStyle = `oklch(0.8 0.07 ${hue})`;
    g.fillRect(0, 0, 128, 128);
    disc(64, 134, 48, `oklch(0.45 0.09 ${(hue + 150) % 360})`);
    disc(64, 54, 25, `oklch(${0.45 + (hue % 7) * 0.06} 0.06 55)`);
    return canvas.convertToBlob();
}
