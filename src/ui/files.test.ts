// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { Message } from "../domain/types.ts";
import type { Source } from "../source/source.ts";
import { SourceContext } from "./data.ts";
import { useFile } from "./files.ts";

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

it("releases a replaced file and creates no URL for one that finishes after cancellation", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:small");
    const release = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const small = Promise.withResolvers<Blob>();
    const full = Promise.withResolvers<Blob>();
    const load = vi.fn().mockReturnValueOnce(small.promise).mockReturnValueOnce(full.promise);
    const source = { load } as unknown as Source;
    const message = { chatId: "chat", id: "file" } as Message;
    const FileView = ({ limit }: { limit?: number }) => useFile(message, "file", true, limit).url;
    const root = createRoot(document.createElement("div"));
    await act(() => {
        root.render(
            createElement(
                SourceContext,
                { value: source },
                createElement(FileView, { limit: 10 }),
                createElement(FileView),
            ),
        );
        return Promise.resolve();
    });
    expect(load).toHaveBeenCalledTimes(2);
    await act(() => {
        small.resolve(new Blob());
        return small.promise;
    });
    expect(release).not.toHaveBeenCalled();
    act(() => root.unmount());
    await act(() => {
        full.resolve(new Blob());
        return full.promise;
    });
    expect(create).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledWith("blob:small");
});
