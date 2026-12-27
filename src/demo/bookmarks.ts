import { markKey, type Bookmark } from "../domain/bookmarks.ts";
import type { BookmarkList } from "../source/source.ts";

/** The demo's bookmarks, which last until the page is reloaded. */
export class DemoBookmarks implements BookmarkList {
    list: Bookmark[] = [];

    constructor(private readonly onChange: () => void) {}

    /** Adds or removes one. */
    set(mark: Bookmark, on: boolean): Promise<void> {
        const others = this.list.filter((b) => markKey(b) !== markKey(mark));
        this.list = on ? [...others, mark] : others;
        this.onChange();
        return Promise.resolve();
    }
}
