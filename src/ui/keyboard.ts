/**
 * Keeps the app in the part of the screen that the on-screen keyboard leaves free. Safari lays the keyboard over the page
 * and pushes the page up, which would hide the name of the chat. Other browsers make the page smaller by themselves.
 */
export function fitKeyboard(): void {
    const seen = window.visualViewport;
    if (!seen) return;
    const root = document.documentElement;
    const fit = () => {
        // Someone who enlarges the page sees a part of it too, without a keyboard.
        const covered = seen.scale > 1.01 ? 0 : window.innerHeight - seen.height;
        const open = covered > 100;
        root.toggleAttribute("data-keyboard", open);
        if (open) root.style.setProperty("--seen", `${seen.height}px`);
        else root.style.removeProperty("--seen");
        if (open) window.scrollTo(0, 0);
    };
    seen.addEventListener("resize", fit);
    seen.addEventListener("scroll", fit);
}
