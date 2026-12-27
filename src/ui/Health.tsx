import { CircleCheck, CircleHelp, CloudOff, Ellipsis, RefreshCw, TriangleAlert, type LucideIcon } from "lucide-react";
import { useContext } from "react";
import { overall, type Area, type Check, type Condition, type Remedy } from "../domain/health.ts";
import type { Stage } from "../domain/unsent.ts";
import { useSnapshot } from "./data.ts";
import { dateName, exact, fileSize } from "./format.ts";
import { Modal } from "./Modal.tsx";
import { Report } from "./Report.tsx";
import { SessionContext } from "./session.ts";
import { useUi } from "./state.ts";
import { useHealth, type Health as Known } from "./useHealth.ts";

const AREAS: Record<Area, string> = {
    connection: "Connection to Beeper",
    encryption: "Encryption",
    storage: "Storage in this browser",
    search: "Search and Activity",
    outbox: "Outbox",
    networks: "Network accounts",
};

/** How each condition looks, what it is called, and what it means when it is the worst of all. */
const CONDITIONS: Record<Condition, { icon: LucideIcon; tone: string; label: string; sum: string }> = {
    healthy: { icon: CircleCheck, tone: "text-good", label: "Working", sum: "No problems found" },
    connecting: { icon: Ellipsis, tone: "text-accent", label: "Connecting", sum: "Connecting to Beeper" },
    syncing: { icon: RefreshCw, tone: "text-accent", label: "Under way", sum: "Catching up" },
    degraded: { icon: TriangleAlert, tone: "text-ink", label: "Limited", sum: "Working, with limits" },
    disconnected: { icon: CloudOff, tone: "text-danger", label: "Disconnected", sum: "Not connected to Beeper" },
    attention: {
        icon: TriangleAlert,
        tone: "text-danger",
        label: "Needs attention",
        sum: "Something needs your attention",
    },
    unknown: { icon: CircleHelp, tone: "text-soft", label: "Unknown", sum: "Not everything is known yet" },
};

const STAGES: Record<Stage, string> = {
    failed: "Not sent",
    unknown: "May not be sent",
    waiting: "Waiting to send",
    blocked: "Behind an earlier message",
    sending: "Sending",
    held: "Not confirmed by the network yet",
};
const whole = new Intl.NumberFormat();

/** The numbers behind what is said about an area. */
function factsOf(area: Area, { status, online, space, index }: Known, stages: Stage[]): [string, string][] {
    switch (area) {
        case "connection":
            return [
                ...(status.last === undefined ? [] : [["Last up to date", exact(status.last)] as [string, string]]),
                ["Your browser reports a network", online ? "Yes" : "No"],
            ];
        case "encryption":
            return index ? [["Messages that can't be read yet", whole.format(index.locked)]] : [];
        case "storage":
            return [
                ...(space.usage === undefined
                    ? []
                    : [["Space used", `About ${fileSize(space.usage)}`] as [string, string]]),
                ...(space.quota === undefined
                    ? []
                    : [["Most this browser allows", `About ${fileSize(space.quota)}`] as [string, string]]),
            ];
        case "search":
            return [
                ...(index ? [["Messages search can find", whole.format(index.count)] as [string, string]] : []),
                ...(index?.since === undefined ? [] : [["Oldest one", dateName(index.since)] as [string, string]]),
            ];
        case "outbox":
            return (Object.keys(STAGES) as Stage[]).flatMap((s): [string, string][] => {
                const n = stages.filter((x) => x === s).length;
                return n ? [[STAGES[s], whole.format(n)]] : [];
            });
        case "networks":
            return [];
    }
}

/** What each remedy is called and does. Verifying needs a session, which the demo has none of. */
function useRemedies(): Partial<Record<Remedy, { label: string; run: () => void }>> {
    const session = useContext(SessionContext);
    const set = useUi((s) => s.set);
    return {
        reload: { label: "Reload Beepette", run: () => location.reload() },
        ...(session ? { verify: { label: "Verify this browser", run: () => set({ dialog: "verify" }) } } : {}),
        outbox: {
            label: "Open the outbox",
            run: () =>
                set({
                    ...{ dialog: undefined, view: "outbox", filter: {} },
                    ...{ network: undefined, label: undefined, selected: undefined },
                }),
        },
        index: { label: "Manage the search index", run: () => set({ dialog: "settings", settingsAt: "search" }) },
    };
}

/** One area: how it is doing, what that means, and what the person can do. */
function Line({
    check: { area, condition, says, note, remedy },
    facts,
    remedies,
}: {
    check: Check;
    facts: [string, string][];
    remedies: ReturnType<typeof useRemedies>;
}) {
    const { icon: Icon, tone, label } = CONDITIONS[condition];
    const act = remedy && remedies[remedy];
    return (
        <li className="flex gap-3 px-3 py-2.5">
            <Icon size={18} role="img" aria-label={label} className={`mt-px shrink-0 ${tone}`} />
            <div className="min-w-0 flex-1">
                <h3 className="font-medium">{AREAS[area]}</h3>
                <p>{says}</p>
                {note && <p className="mt-0.5 text-soft">{note}</p>}
                {act && (
                    <button type="button" className="side-btn mt-2" onClick={act.run}>
                        {act.label}
                    </button>
                )}
                {facts.length > 0 && (
                    <details className="mt-1">
                        <summary className="cursor-pointer text-soft touch:py-2">Details</summary>
                        <dl className="mt-1 space-y-1">
                            {facts.map(([name, value]) => (
                                <div key={name} className="flex justify-between gap-4">
                                    <dt className="text-soft">{name}</dt>
                                    <dd className="text-right font-medium">{value}</dd>
                                </div>
                            ))}
                        </dl>
                    </details>
                )}
            </div>
        </li>
    );
}

/** The dialog that shows where a problem is, and what can be done about it. */
export function Health({ onClose }: { onClose: () => void }) {
    const health = useHealth();
    const { outbox } = useSnapshot();
    const remedies = useRemedies();
    const stages = outbox?.map((u) => u.stage) ?? [];
    return (
        <Modal label="Connection health" onClose={onClose} className="my-auto w-[min(30rem,calc(100vw-2rem))]">
            <div className="flex max-h-[calc(100dvh-2rem)] flex-col p-5 text-sm max-[490px]:px-4 max-[490px]:py-3">
                <h2 className="text-title font-semibold">Connection health</h2>
                <p role="status" className="mt-0.5 text-soft">
                    {CONDITIONS[overall(health.checks)].sum}
                </p>
                <div className="-mr-3 min-h-0 overflow-y-auto pr-3 pb-1 [scrollbar-width:thin]">
                    <ul className="mt-3 divide-y divide-line rounded-xl border border-line">
                        {health.checks.map((c) => (
                            <Line key={c.area} check={c} facts={factsOf(c.area, health, stages)} remedies={remedies} />
                        ))}
                    </ul>
                    <Report />
                </div>
                <div className="pt-3">
                    <button
                        type="button"
                        data-first
                        onClick={onClose}
                        className="h-8 touch:h-10 rounded-lg bg-accent px-3 font-medium text-on-accent"
                    >
                        Close
                    </button>
                </div>
            </div>
        </Modal>
    );
}
