import { CircleCheck, CircleHelp, CloudOff, Ellipsis, RefreshCw, TriangleAlert, type LucideIcon } from "lucide-react";
import { useContext, useState, type ReactNode } from "react";
import { overall, type Area, type Check, type Condition, type Remedy } from "../domain/health.ts";
import { STANDINGS } from "../domain/standing.ts";
import type { Stage } from "../domain/unsent.ts";
import { useSnapshot } from "./data.ts";
import { exact, fileSize } from "./format.ts";
import { SearchSetting } from "./SearchSetting.tsx";
import { Fold } from "./SettingParts.tsx";
import { SessionContext } from "./session.ts";
import { useUi } from "./state.ts";
import { useHealth, type Health as Known } from "./useHealth.ts";

const AREAS: Record<Area, string> = {
    connection: "Connection to Beeper",
    encryption: "Encryption",
    storage: "Storage in this browser",
    search: "Search and Activity",
    outbox: "Outbox",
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

/** The stages in the order in which they need the person. */
const STAGES: Stage[] = ["failed", "unknown", "waiting", "blocked", "sending", "held"];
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
            return [];
        case "outbox":
            return STAGES.flatMap((s): [string, string][] => {
                const n = stages.filter((x) => x === s).length;
                return n ? [[STANDINGS[s], whole.format(n)]] : [];
            });
    }
}

/** What each remedy is called and does. Verifying needs a session, which the demo has none of. */
function useRemedies(): Partial<Record<Remedy, { label: string; run: () => void }>> {
    const session = useContext(SessionContext);
    const set = useUi((s) => s.set);
    const verify = () => set({ dialog: "verify" });
    return {
        reload: { label: "Reload Beepette", run: () => location.reload() },
        ...(session && {
            verify: { label: "Verify this browser", run: verify },
            unlock: { label: "Unlock older messages", run: verify },
        }),
        outbox: {
            label: "Open the outbox",
            run: () =>
                set({
                    dialog: undefined,
                    view: "outbox",
                    filter: {},
                    network: undefined,
                    label: undefined,
                    selected: undefined,
                }),
        },
    };
}

/** What can be unfolded below an area. It is only there while it is open, because counting takes work. */
function Details({ needed, children }: { needed: boolean; children: ReactNode }) {
    const [chosen, setChosen] = useState<boolean>();
    const open = chosen ?? needed;
    return (
        <details className="mt-1" open={open} onToggle={(e) => setChosen(e.currentTarget.open)}>
            <Fold className="min-h-7! font-normal! text-soft touch:min-h-10!">Details</Fold>
            {open && <div className="mt-1">{children}</div>}
        </details>
    );
}

/** The numbers behind an area. */
const Facts = ({ of }: { of: [string, string][] }) => (
    <dl className="space-y-1">
        {of.map(([name, value]) => (
            <div key={name} className="flex justify-between gap-4">
                <dt className="text-soft">{name}</dt>
                <dd className="text-right font-medium">{value}</dd>
            </div>
        ))}
    </dl>
);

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
                {area === "search" ? (
                    // What puts the index right is in there.
                    <Details needed={condition === "degraded" || condition === "syncing"}>
                        <SearchSetting />
                    </Details>
                ) : (
                    facts.length > 0 && (
                        <Details needed={false}>
                            <Facts of={facts} />
                        </Details>
                    )
                )}
            </div>
        </li>
    );
}

/** Shows where a problem is, and what can be done about it. */
export function Health() {
    const health = useHealth();
    const { outbox } = useSnapshot();
    const remedies = useRemedies();
    const stages = outbox?.map((u) => u.stage) ?? [];
    return (
        <div className="text-sm">
            <p role="status" className="mt-1 px-1 text-soft">
                {CONDITIONS[overall(health.checks)].sum}
            </p>
            <ul className="mt-2 divide-y divide-line rounded-xl border border-line">
                {health.checks.map((c) => (
                    <Line key={c.area} check={c} facts={factsOf(c.area, health, stages)} remedies={remedies} />
                ))}
            </ul>
        </div>
    );
}
