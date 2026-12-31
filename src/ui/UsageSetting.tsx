import { Line } from "./SettingParts.tsx";
import { shareUsage, useSharing } from "./state.ts";

/** The same browser preference before sign-in and in Settings. */
export function UsageSetting() {
    const sharing = useSharing();
    return (
        <Line
            label="Help improve Beepette"
            note="Shares which features you use and how often, without messages, search terms or account identifiers. Daily totals stay on Cloudflare for 90 days."
        >
            {(noteId) => (
                <input
                    type="checkbox"
                    className="switch"
                    aria-describedby={noteId}
                    checked={sharing}
                    onChange={(e) => shareUsage(e.target.checked)}
                />
            )}
        </Line>
    );
}
