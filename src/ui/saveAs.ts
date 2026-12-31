/** @file Saves files to the person's downloads. */

/** Has the browser save what is at an address. It is never opened in the page, where it could act as Beepette. */
export function offer(url: string, name: string): void {
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
}

/** Saves a file that isn't part of a message to the person's downloads. */
export function saveAs(file: Blob, name: string): void {
    const url = URL.createObjectURL(file);
    offer(url, name);
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
