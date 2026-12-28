import { useEffect, useState } from "react";
import { reportOn } from "../domain/report.ts";
import { ContactLink, ProjectLink } from "./About.tsx";
import { useSnapshot } from "./data.ts";
import { Fold } from "./SettingParts.tsx";

/** Saves the report as a text file. */
function save(text: string): void {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "beepette-report.txt";
    a.click();
    // The browser needs the address a little longer than the click.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** The report's text, and the ways to copy or save it. */
function ReportText() {
    const snapshot = useSnapshot();
    const [storedBytes, setStored] = useState<number>();
    useEffect(() => {
        let on = true;
        void navigator.storage.estimate().then(
            ({ usage }) => on && setStored(usage),
            () => undefined,
        );
        return () => {
            on = false;
        };
    }, []);
    const { changes, status, unsent = 0 } = snapshot;
    const text = reportOn(snapshot, {
        browser: navigator.userAgent,
        changes,
        status: status.kind,
        storedBytes,
        unsent,
    });
    return (
        <>
            <div className="mt-1 flex flex-wrap gap-x-4 text-sm text-accent">
                <ProjectLink path="/issues/new" label="Open a GitHub issue" mark />
                <ContactLink address="support" label="Email support" />
                <ContactLink address="security" label="Report a vulnerability privately" />
            </div>
            <p className="mt-2 text-sm text-soft">
                Review your browser details before sharing. Nothing is sent automatically.
            </p>
            <textarea readOnly aria-label="Report" value={text} rows={8} className="field mt-2 resize-none text-xs!" />
            <button type="button" className="side-btn mt-2" onClick={() => save(text)}>
                Save report
            </button>
        </>
    );
}

/**
 * The part of the settings with the ways to reach the project. The report is made only once this is opened, so that the
 * settings don't follow every change to the chats.
 */
export function Report() {
    const [open, setOpen] = useState(false);
    return (
        <section data-section="Feedback" tabIndex={-1} aria-label="Feedback" className="mt-1">
            <details onToggle={(e) => setOpen(e.currentTarget.open)}>
                <Fold>Feedback</Fold>
                {open && <ReportText />}
            </details>
        </section>
    );
}
