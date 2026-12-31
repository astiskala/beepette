/** How far a key moves in a list: 1 for the arrow down, -1 for the arrow up, and 0 for any other key. */
export function arrowStep(key: string): 1 | -1 | 0 {
    if (key === "ArrowDown") return 1;
    return key === "ArrowUp" ? -1 : 0;
}
