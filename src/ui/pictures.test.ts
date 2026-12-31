// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { Source } from "../source/source.ts";
import { SourceContext } from "./data.ts";
import { usePicture } from "./pictures.ts";

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

it("shares a delayed load, skips departed rows and releases only unseen pictures", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    let next = 0;
    const create = vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:${next++}`);
    const release = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const picture = vi.fn(() => Promise.resolve(new Blob()));
    const source = { picture } as unknown as Source;
    const Row = ({ id }: { id: string }) => usePicture(id);
    const root = createRoot(document.createElement("div"));
    const show = (...ids: string[]) =>
        act(() => {
            root.render(
                createElement(SourceContext, { value: source }, ...ids.map((id) => createElement(Row, { id }))),
            );
        });
    show("visible", "skipped");
    await act(() => vi.advanceTimersByTimeAsync(100));
    show("visible", "visible");
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(picture).toHaveBeenCalledOnce();
    expect(create).toHaveBeenCalledOnce();
    show("visible", ...Array.from({ length: 130 }, (_, i) => String(i)));
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(release).not.toHaveBeenCalled();
    show("visible");
    expect(release).toHaveBeenCalledTimes(2);
    expect(release).not.toHaveBeenCalledWith("blob:0");
    act(() => root.unmount());
});

it("tries a failed picture again for a new row, while another row still shows it", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:back");
    const picture = vi.fn(() => Promise.resolve(new Blob())).mockRejectedValueOnce(new Error("offline"));
    const source = { picture } as unknown as Source;
    const Row = () => usePicture("failing");
    const place = document.createElement("div");
    const root = createRoot(place);
    const show = (rows: number) =>
        act(() => {
            const all = Array.from({ length: rows }, (_, key) => createElement(Row, { key }));
            root.render(createElement(SourceContext, { value: source }, all));
        });
    show(1);
    await act(() => vi.advanceTimersByTimeAsync(200));
    show(2);
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(picture).toHaveBeenCalledOnce();
    await act(() => vi.advanceTimersByTimeAsync(5 * 60_000));
    show(3);
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(picture).toHaveBeenCalledTimes(2);
    expect(place.textContent).toBe("blob:back".repeat(3));
    act(() => root.unmount());
});

it("loads a picture whose row comes back at any moment around its skipped turn", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:late");
    const Row = ({ id }: { id: string }) => usePicture(id);
    const missed: number[] = [];
    for (let moment = 0; moment < 12; moment++) {
        const busy = Promise.withResolvers<Blob>();
        const late = `late ${moment}`;
        const picture = vi.fn((id: string) => (id === late ? Promise.resolve(new Blob()) : busy.promise));
        const source = { picture } as unknown as Source;
        const root = createRoot(document.createElement("div"));
        const show = (...ids: string[]) => {
            act(() => {
                const rows = ids.map((id) => createElement(Row, { id, key: id }));
                root.render(createElement(SourceContext, { value: source }, rows));
            });
        };
        const full = Array.from({ length: 6 }, (_, i) => `busy ${moment} ${i}`);
        show(...full, late);
        await act(() => vi.advanceTimersByTimeAsync(200));
        show(...full);
        busy.resolve(new Blob());
        for (let i = 0; i < moment; i++) await Promise.resolve();
        show(...full, late);
        await act(() => vi.advanceTimersByTimeAsync(400));
        if (!picture.mock.calls.some(([id]) => id === late)) missed.push(moment);
        act(() => root.unmount());
    }
    expect(missed).toEqual([]);
});
