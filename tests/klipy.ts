/** @file Stands in for KLIPY, so that no test reaches it. */

import type { Page } from "@playwright/test";

/** A picture that turns from red to blue. */
const MOVING = Buffer.from(
    "R0lGODlhEAAQAPcfMQAAACQAAEgAAGwAAJAAALQAANgAAPwAAAAkACQkAEgkAGwkAJAkALQkANgkAPwkAABIACRIAEhIAGxIAJBIALRIANhIAPxIAABsACRsAEhsAGxsAJBsALRsANhsAPxsAACQACSQAEiQAGyQAJCQALSQANiQAPyQAAC0ACS0AEi0AGy0AJC0ALS0ANi0APy0AADYACTYAEjYAGzYAJDYALTYANjYAPzYAAD8ACT8AEj8AGz8AJD8ALT8ANj8APz8AAAAVSQAVUgAVWwAVZAAVbQAVdgAVfwAVQAkVSQkVUgkVWwkVZAkVbQkVdgkVfwkVQBIVSRIVUhIVWxIVZBIVbRIVdhIVfxIVQBsVSRsVUhsVWxsVZBsVbRsVdhsVfxsVQCQVSSQVUiQVWyQVZCQVbSQVdiQVfyQVQC0VSS0VUi0VWy0VZC0VbS0Vdi0Vfy0VQDYVSTYVUjYVWzYVZDYVbTYVdjYVfzYVQD8VST8VUj8VWz8VZD8VbT8Vdj8Vfz8VQAAqiQAqkgAqmwAqpAAqrQAqtgAqvwAqgAkqiQkqkgkqmwkqpAkqrQkqtgkqvwkqgBIqiRIqkhIqmxIqpBIqrRIqthIqvxIqgBsqiRsqkhsqmxsqpBsqrRsqthsqvxsqgCQqiSQqkiQqmyQqpCQqrSQqtiQqvyQqgC0qiS0qki0qmy0qpC0qrS0qti0qvy0qgDYqiTYqkjYqmzYqpDYqrTYqtjYqvzYqgD8qiT8qkj8qmz8qpD8qrT8qtj8qvz8qgAA/yQA/0gA/2wA/5AA/7QA/9gA//wA/wAk/yQk/0gk/2wk/5Ak/7Qk/9gk//wk/wBI/yRI/0hI/2xI/5BI/7RI/9hI//xI/wBs/yRs/0hs/2xs/5Bs/7Rs/9hs//xs/wCQ/ySQ/0iQ/2yQ/5CQ/7SQ/9iQ//yQ/wC0/yS0/0i0/2y0/5C0/7S0/9i0//y0/wDY/yTY/0jY/2zY/5DY/7TY/9jY//zY/wD8/yT8/0j8/2z8/5D8/7T8/9j8//z8/yH/C05FVFNDQVBFMi4wAwEAAAAh+QQEFAAfACwAAAAAEAAQAAAIJwAPCBxIsKDBgwgTDjRwkKHChxAjQnRYkKLEixgXNszIsWPFjQIDAgAh+QQFFAAAACwPAA8AAQABAAAIBAABBAQAIfkEBRQAAAAsAAAAABAAEAAACCgAAQEbSBCYwIIIEypcyLAhw4MIITqcSHGiRIIXK2rc+FBhRo4gGwYEACH5BAUUAAAALA8ADwABAAEAAAgEAAEEBAA7",
    "base64",
);
/** The same as a silent clip, without the kind of box that can name a place, which Beepette would blank. */
export const CLIP = Buffer.from(
    "AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAMsbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAAyAAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAnt0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAAyAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAABAAAAAQAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAMgAAAQAAABAAAAAAHzbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAAAoAAAAIABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABnm1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAV5zdGJsAAAAvnN0c2QAAAAAAAAAAQAAAK5hdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAABAAEABIAAAASAAAAAAAAAABDExhdmMgbGlieDI2NAAAAAAAAAAAAAAAAAAAAAAAAAAAGP//AAAANGF2Y0MBZAAK/+EAF2dkAAqs2V7ARAAAAwAEAAADACg8SJZYAQAGaOvjyyLA/fj4AAAAABBwYXNwAAAAAQAAAAEAAAAUYnRydAAAAAAAACCAAAAggAAAABhzdHRzAAAAAAAAAAEAAAAEAAAIAAAAABRzdHNzAAAAAAAAAAEAAAABAAAAGGN0dHMAAAAAAAAAAQAAAAQAABAAAAAAHHN0c2MAAAAAAAAAAQAAAAEAAAAEAAAAAQAAACRzdHN6AAAAAAAAAAAAAAAEAAAC5QAAAAwAAAA+AAAAEQAAABRzdGNvAAAAAAAAAAEAAANcAAAAPWZyZWUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhmcmVlAAADSG1kYXQAAAKtBgX//6ncRem95tlIt5Ys2CDZI+7veDI2NCAtIGNvcmUgMTY0IHIzMTA4IDMxZTE5ZjkgLSBILjI2NC9NUEVHLTQgQVZDIGNvZGVjIC0gQ29weWxlZnQgMjAwMy0yMDIzIC0gaHR0cDovL3d3dy52aWRlb2xhbi5vcmcveDI2NC5odG1sIC0gb3B0aW9uczogY2FiYWM9MSByZWY9MyBkZWJsb2NrPTE6MDowIGFuYWx5c2U9MHgzOjB4MTEzIG1lPWhleCBzdWJtZT03IHBzeT0xIHBzeV9yZD0xLjAwOjAuMDAgbWl4ZWRfcmVmPTEgbWVfcmFuZ2U9MTYgY2hyb21hX21lPTEgdHJlbGxpcz0xIDh4OGRjdD0xIGNxbT0wIGRlYWR6b25lPTIxLDExIGZhc3RfcHNraXA9MSBjaHJvbWFfcXBfb2Zmc2V0PS0yIHRocmVhZHM9MSBsb29rYWhlYWRfdGhyZWFkcz0xIHNsaWNlZF90aHJlYWRzPTAgbnI9MCBkZWNpbWF0ZT0xIGludGVybGFjZWQ9MCBibHVyYXlfY29tcGF0PTAgY29uc3RyYWluZWRfaW50cmE9MCBiZnJhbWVzPTMgYl9weXJhbWlkPTIgYl9hZGFwdD0xIGJfYmlhcz0wIGRpcmVjdD0xIHdlaWdodGI9MSBvcGVuX2dvcD0wIHdlaWdodHA9MiBrZXlpbnQ9MjUwIGtleWludF9taW49NSBzY2VuZWN1dD00MCBpbnRyYV9yZWZyZXNoPTAgcmNfbG9va2FoZWFkPTQwIHJjPWNyZiBtYnRyZWU9MSBjcmY9MjMuMCBxY29tcD0wLjYwIHFwbWluPTAgcXBtYXg9NjkgcXBzdGVwPTQgaXBfcmF0aW89MS40MCBhcT0xOjEuMDAAgAAAADBliIQAf7VAUJhYiQSjfUa6+fJb9yUI5+GhzSA31K54UZISfN9NIBxq9OiQ0cFoh6UAAAAIQZohbEX//sAAAAA6QYiQgI+8QFEYHAaIsxUxlcKdCHA/pnjP6kTv75QeLtWmhDZ6qb+voDKvrjsbZ0qTM8LjPnca7Qsa6QAAAA1BmmNJ4Q8mUwIv//7A",
    "base64",
);

/** One GIF as KLIPY describes it. */
const entry = (slug: string) => {
    const file = (format: string, bytes: number) => ({
        url: `https://static.klipy.com/ii/${slug}.${format}`,
        width: 16,
        height: 16,
        size: bytes,
    });
    const files = {
        gif: file("gif", MOVING.length),
        webp: file("webp", 1),
        jpg: file("jpg", 1),
        mp4: file("mp4", CLIP.length),
    };
    return { slug, title: slug.replaceAll("-", " "), file: { md: files, sm: files }, type: "gif" };
};

/** Answers in KLIPY's place, two pages for each search. Returns what it was asked, and can be told to refuse. */
export async function playKlipy(page: Page): Promise<{ asked: string[]; fails: boolean }> {
    const klipy = { asked: [] as string[], fails: false };
    const headers = { "Access-Control-Allow-Origin": "*" };
    await page.route(/^https:\/\/[\w.]*klipy\.com\//, async (route) => {
        const url = new URL(route.request().url());
        klipy.asked.push(url.pathname + url.search);
        if (klipy.fails) return route.fulfill({ status: 429, headers, json: { result: false } });
        if (url.hostname !== "api.klipy.com") {
            const clip = url.pathname.endsWith(".mp4");
            const contentType = clip ? "video/mp4" : "image/gif";
            return route.fulfill({ headers, contentType, body: clip ? CLIP : MOVING });
        }
        const words = url.searchParams.get("q") ?? "popular";
        const at = Number(url.searchParams.get("page"));
        const data = words === "nothing" ? [] : Array.from({ length: 24 }, (_, i) => entry(`${words}-${at}-${i}`));
        return route.fulfill({
            headers,
            json: { result: true, data: { data, current_page: at, per_page: 24, has_next: at < 2 && data.length > 0 } },
        });
    });
    return klipy;
}
