/**
 * Asks for the browser's own Back button in the window of the installed app, on a computer. A phone has one already, and
 * would show the address above the app instead. A manifest can't tell the two apart, so there is one for each.
 */
export function fitManifest(): void {
    if (matchMedia("(pointer: coarse)").matches) return;
    document.querySelector('link[rel="manifest"]')?.setAttribute("href", "/desktop.webmanifest");
}
