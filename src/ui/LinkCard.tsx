import type { LinkInfo, Message } from "../domain/types.ts";
import { useFile } from "./files.ts";

/**
 * The largest picture to load, in bytes. It comes with the message, so one that is bigger than this isn't what it says.
 */
const BIGGEST = 3e6;

/** The picture that came with a link's preview. */
function LinkPicture({ m, index }: { m: Message; index: number }) {
    const { url, error, big } = useFile(m, { link: index }, true, BIGGEST);
    if (error || big) return null;
    return (
        <span className="size-14 shrink-0 overflow-hidden rounded-md bg-line">
            {url && <img src={url} alt="" className="size-full object-cover" />}
        </span>
    );
}

/** The preview of one link. The site always shows, because the sender's app chose the other words. */
function LinkCard({ m, link }: { m: Message; link: LinkInfo }) {
    return (
        <a
            href={link.href}
            target="_blank"
            rel="noreferrer noopener"
            className="mt-1.5 mb-0.5 flex max-w-full items-start gap-2.5 rounded-lg border border-line bg-page p-2 text-sm hover:bg-hover"
        >
            {link.picture !== undefined && <LinkPicture m={m} index={link.picture} />}
            <span className="min-w-0">
                <span className="line-clamp-2 font-medium wrap-anywhere">{link.title}</span>
                {link.about && <span className="line-clamp-2 text-soft wrap-anywhere">{link.about}</span>}
                <span className="block text-xs text-soft wrap-anywhere">{new URL(link.href).host}</span>
            </span>
        </a>
    );
}

/** The previews of the links in a message. */
export const LinkCards = ({ m }: { m: Message }) =>
    m.links?.map((link) => <LinkCard key={link.href} m={m} link={link} />);
