import { Face } from "./bits.tsx";
import { optionId, type Mentions } from "./useMentions.ts";

/** The people who match what is typed after an @. */
export function MentionList({ mentions: { list, options, active, pick } }: { mentions: Mentions }) {
    if (!options.length) return null;
    return (
        <div role="listbox" id={list} aria-label="People to mention" className="border-b border-line p-1.5">
            {options.map((p, i) => (
                /* eslint-disable-next-line jsx-a11y-x/click-events-have-key-events, jsx-a11y-x/interactive-supports-focus --
                   Focus stays in the text box, which names the active option. */
                <div
                    key={p.id}
                    id={optionId(list, i)}
                    role="option"
                    aria-selected={i === active}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => pick(p)}
                    className="pick flex items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-hover aria-selected:bg-tint"
                >
                    <Face name={p.name} picture={p.picture} size={24} />
                    <span className="truncate">{p.name}</span>
                </div>
            ))}
        </div>
    );
}
