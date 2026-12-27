import { useState, type ReactNode } from "react";
import type { Rich } from "../domain/types.ts";
import { linksIn } from "./links.ts";

const LINK = "text-accent underline underline-offset-2";
const external = { target: "_blank", rel: "noreferrer noopener" } as const;

/** Shows text with its web addresses as links. Nothing from a message is ever treated as HTML. */
function Linked({ text }: { text: string }) {
    const parts: ReactNode[] = [];
    let at = 0;
    for (const { from, to, url } of linksIn(text)) {
        parts.push(
            text.slice(at, from),
            <a key={from} href={url} {...external} className={LINK}>
                {url}
            </a>,
        );
        at = to;
    }
    return [...parts, text.slice(at)];
}

/** The plain words of formatted text. */
const words = (nodes: Rich[]): string => nodes.map((n) => (typeof n === "string" ? n : words(n.children))).join("");
/** The host of an address, or nothing if it isn't one. */
const hostOf = (address: string) => (URL.canParse(address) ? new URL(address).host : "");

/** A link whose words look like another address says where it really goes. */
function Link({ href, children }: { href: string; children: Rich[] }) {
    const text = words(children).trim();
    const host = hostOf(href);
    const claims = /^(?:https?:\/\/)?[\w-]+(?:\.[\w-]+)+(?:\/\S*)?$/i.test(text)
        ? hostOf(/^https?:/i.test(text) ? text : `https://${text}`)
        : "";
    const misleading = claims && host && claims.replace(/^www\./, "") !== host.replace(/^www\./, "");
    return (
        <a href={href} title={href} {...external} className={LINK}>
            {/* Links inside links aren't allowed, so the words stay plain. */}
            {text || host}
            {misleading && ` (goes to ${host})`}
        </a>
    );
}

/** Covered text, which shows once it is pressed. */
function Spoiler({ children }: { children: ReactNode }) {
    const [shown, setShown] = useState(false);
    return shown ? (
        <span className="rounded bg-hover px-0.5">{children}</span>
    ) : (
        <button
            type="button"
            onClick={() => setShown(true)}
            className="rounded bg-soft px-1.5 text-xs text-page hover:bg-ink"
        >
            Show hidden text
        </button>
    );
}

/** One piece of formatted text as React elements. */
function Node({ node }: { node: Rich }) {
    if (typeof node === "string") return <Linked text={node} />;
    const inner = <Nodes list={node.children} />;
    switch (node.tag) {
        case "b":
            return <strong className="font-semibold">{inner}</strong>;
        case "i":
            return <em>{inner}</em>;
        case "u":
            return <u>{inner}</u>;
        case "s":
            return <s>{inner}</s>;
        case "code":
            return <code className="rounded bg-hover px-1 font-mono text-[0.92em]">{inner}</code>;
        case "pre":
            return (
                <pre className="my-1 overflow-x-auto rounded-md bg-hover px-2.5 py-1.5 font-mono text-[0.92em]">
                    {words(node.children)}
                </pre>
            );
        case "quote":
            return <blockquote className="my-1 border-l-2 border-line pl-2.5 text-soft">{inner}</blockquote>;
        case "ul":
            return <ul className="my-1 list-disc pl-5">{inner}</ul>;
        case "ol":
            return <ol className="my-1 list-decimal pl-5">{inner}</ol>;
        case "li":
            return <li>{inner}</li>;
        case "h":
            return <span className="block font-semibold">{inner}</span>;
        case "p":
            return <span className="block not-first:mt-1.5">{inner}</span>;
        case "br":
            return <br />;
        case "hr":
            return <hr className="my-1.5 border-line" />;
        case "a":
            return <Link href={node.href ?? ""}>{node.children}</Link>;
        case "spoiler":
            return <Spoiler>{inner}</Spoiler>;
        case "mention":
            return (
                <span data-mention className="font-medium text-accent">
                    {inner}
                </span>
            );
    }
}

/** Several pieces of formatted text, one after another. */
const Nodes = ({ list }: { list: Rich[] }) => list.map((n, i) => <Node key={i} node={n} />);

/** The words of a message, formatted if they came that way. */
export const Words = ({ text, rich }: { text: string; rich: Rich[] | undefined }) =>
    rich ? (
        <div className="break-words">
            <Nodes list={rich} />
        </div>
    ) : (
        <span className="break-words whitespace-pre-wrap">
            <Linked text={text} />
        </span>
    );
