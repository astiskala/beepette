import type { ReactNode } from "react";

/** The layout that every page before the chats shares. */
export function Screen({ title, children }: { title: string; children: ReactNode }) {
    return (
        <main className="grid h-full place-items-center overflow-y-auto bg-panel p-6">
            <div className="w-full max-w-sm">
                <img src="/icon.svg" alt="" width={44} height={44} />
                <h1 className="mt-5 text-xl font-semibold">{title}</h1>
                {children}
            </div>
        </main>
    );
}
