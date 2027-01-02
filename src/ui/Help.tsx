import { useSnapshot } from "./data.ts";
import { ALT, MOD, SHORTCUTS } from "./keys.ts";
import { DialogHead, Modal } from "./Modal.tsx";
import { useUi } from "./state.ts";

/** Whether a shortcut is a letter, a number or a sign by itself, which can be turned off. */
const isLetter = (keys: string[]) => /^[A-Z?/+1]$/.test(keys.find((k) => k !== "Shift") ?? "");

/** The list of keyboard shortcuts that work now, in two columns where there is room. */
export function Help({ onClose }: { onClose: () => void }) {
    const letterKeys = useUi((s) => s.letterKeys);
    const { changes } = useSnapshot();
    const groups = SHORTCUTS.map(({ title, of }) => ({
        title,
        of: of.filter((s) => (!s.changes || changes === "on") && (letterKeys || !isLetter(s.keys))),
    })).filter((g) => g.of.length > 0);
    return (
        <Modal label="Shortcuts" onClose={onClose} className="my-auto w-[min(48rem,calc(100vw-2rem))]">
            <div className="flex max-h-[calc(100dvh-2rem)] flex-col">
                <DialogHead title="Shortcuts" onClose={onClose} />
                {/* It takes the focus so that the keys scroll it, starting at the top. */}
                <div
                    role="region"
                    aria-label="All shortcuts"
                    // eslint-disable-next-line jsx-a11y-x/no-noninteractive-tabindex -- a list that scrolls has to be reachable by keyboard
                    tabIndex={0}
                    data-first
                    className="dialog-body text-sm -outline-offset-2"
                >
                    <div className="gap-x-10 sm:columns-2">
                        {groups.map(({ title, of }) => (
                            <section key={title} className="break-inside-avoid pt-4">
                                <h3 className="mb-1.5 text-xs font-semibold text-soft">{title}</h3>
                                <dl className="space-y-1.5">
                                    {of.map((s) => (
                                        <div key={s.label} className="flex items-center justify-between gap-3">
                                            <dt>{s.label}</dt>
                                            <dd className="flex shrink-0 items-center gap-1">
                                                {s.keys.map((k) =>
                                                    k === "–" ? (
                                                        <span key={k}>{k}</span>
                                                    ) : (
                                                        <kbd key={k} className="key">
                                                            {k.replace("Mod", () => MOD).replace("Alt", () => ALT)}
                                                        </kbd>
                                                    ),
                                                )}
                                            </dd>
                                        </div>
                                    ))}
                                </dl>
                            </section>
                        ))}
                    </div>
                    {!letterKeys && <p className="mt-4 text-soft">Single-letter shortcuts are off in the settings.</p>}
                </div>
            </div>
        </Modal>
    );
}
