import { Download, Mail, Phone, UserRound } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Contact } from "../domain/contacts.ts";
import { BIGGEST_CARD } from "../domain/shared.ts";
import type { Media, Message } from "../domain/types.ts";
import type { Source } from "../source/source.ts";
import { Spinner } from "./bits.tsx";
import { useSource } from "./data.ts";
import { useDownload } from "./files.ts";
import { FileCard } from "./MediaView.tsx";
import { useSeen } from "./useSeen.ts";

/** Loads a card and reads who is in it. The reader loads only once there is a card to read. */
async function read(source: Source, m: Message, signal: AbortSignal): Promise<Contact[]> {
    const [file, { contactsIn }] = await Promise.all([
        source.load(m, "file", { limit: BIGGEST_CARD, signal }),
        import("../domain/contacts.ts"),
    ]);
    return contactsIn(await file.text());
}

/** One person on a card. Pressing a number or an address opens the app for it. */
const Person = ({ contact: { name, company, ways } }: { contact: Contact }) => (
    <li className="flex gap-2.5">
        <UserRound size={22} className="mt-0.5 shrink-0 text-soft" />
        <span className="min-w-0">
            <span className="block font-medium wrap-anywhere">{name}</span>
            {company && <span className="block text-xs text-soft wrap-anywhere">{company}</span>}
            {ways.map(({ kind, value }) => (
                <a
                    key={kind + value}
                    href={`${kind === "phone" ? "tel" : "mailto"}:${encodeURIComponent(kind === "phone" ? value.replaceAll(/[^\d+*#,;]/g, "") : value)}`}
                    className="mt-0.5 flex items-center gap-1.5 text-sm underline decoration-soft underline-offset-2 wrap-anywhere"
                >
                    {kind === "phone" ? <Phone size={13} /> : <Mail size={13} />} {value}
                </a>
            ))}
        </span>
    </li>
);

/** A contact card in a message. Until it is read, and if it can't be, it is a file to save. */
export function Contacts({ m, media }: { m: Message; media: Media }) {
    const source = useSource();
    const { saving, save } = useDownload(m, media);
    const box = useRef<HTMLDivElement>(null);
    const seen = useSeen(box);
    const [people, setPeople] = useState<Contact[]>([]);
    useEffect(() => {
        if (!seen) return;
        const stop = new AbortController();
        read(source, m, stop.signal).then(
            (found) => !stop.signal.aborted && setPeople(found),
            () => undefined,
        );
        return () => stop.abort();
        // eslint-disable-next-line react-hooks/exhaustive-deps -- the id stands for the message, which can be a new object
    }, [source, m.id, seen]);
    return (
        <div ref={box}>
            {people.length ? (
                <>
                    <ul aria-label="Contact card" className="space-y-2.5">
                        {people.map((p, i) => (
                            <Person key={i} contact={p} />
                        ))}
                    </ul>
                    <button
                        type="button"
                        aria-busy={saving}
                        onClick={save}
                        className="mt-1.5 flex items-center gap-1 rounded-md py-0.5 text-xs text-soft hover:text-ink"
                    >
                        {saving ? <Spinner size={12} /> : <Download size={12} />} Save contact
                    </button>
                </>
            ) : (
                <FileCard m={m} media={media} />
            )}
        </div>
    );
}
