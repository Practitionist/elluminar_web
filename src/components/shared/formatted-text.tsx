import { Fragment, type ReactNode } from "react";
import type { Token } from "marked";

import { parseMarkdown, safeHref, sitePath } from "@/lib/markdown";
import { cn } from "@/lib/utils";

/**
 * The one place that shows the Markdown of a lesson or a description, on the page and in the editor's preview. It builds
 * React elements from the parts it knows and shows any other part as the text it is, so scripts, attributes and
 * addresses that are not web or mail addresses do nothing.
 */
export function FormattedText({
  text,
  topHeading = 2,
  ownSite = false,
  className,
}: {
  text: string;
  /** The level of the largest heading in the text: one below the heading that the text stands under. */
  topHeading?: 2 | 3;
  /** A blog article, which we write ourselves: paths of our site are links, and pictures of our site are shown. */
  ownSite?: boolean;
  className?: string;
}) {
  const parts = parseMarkdown(text);
  if (!parts) return <div className={cn("break-words whitespace-pre-line", className)}>{text}</div>;
  // One line between two blocks, as an empty line looked in a plain text.
  return <div className={cn("space-y-[1lh] break-words", className)}>{show(parts, { topHeading, ownSite })}</div>;
}

const HEADING_CLASS = ["text-xl", "text-lg", "text-base"];

type Look = { topHeading: number; ownSite: boolean };

function show(parts: Token[], look: Look): ReactNode[] {
  return parts.map((part, i) => <Fragment key={i}>{showPart(part, look)}</Fragment>);
}

function showPart(part: Token, look: Look): ReactNode {
  const inside = () => ("tokens" in part && part.tokens ? show(part.tokens, look) : part.raw);
  switch (part.type) {
    case "space":
      return null;
    case "br":
      return <br />;
    case "hr":
      return <hr className="border-border" />;
    case "paragraph":
      return <p>{inside()}</p>;
    case "heading": {
      const Heading = `h${Math.min(look.topHeading + part.depth - 1, 6)}` as "h2";
      return (
        <Heading className={cn("font-display font-medium tracking-tight", HEADING_CLASS[part.depth - 1])}>
          {inside()}
        </Heading>
      );
    }
    case "list": {
      const items = (part.items as Token[]).map((item, i) => (
        <li key={i}>{"tokens" in item && item.tokens ? show(item.tokens, look) : item.raw}</li>
      ));
      return part.ordered ? (
        <ol start={Number(part.start) || 1} className="list-decimal space-y-1 pl-6">
          {items}
        </ol>
      ) : (
        <ul className="list-disc space-y-1 pl-6">{items}</ul>
      );
    }
    case "strong":
      return <strong className="font-bold">{inside()}</strong>;
    case "em":
      return <em>{inside()}</em>;
    case "codespan":
      return <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.9em]">{part.text}</code>;
    case "code":
      return (
        <pre
          tabIndex={0}
          aria-label="Code"
          className="max-w-full overflow-x-auto rounded-lg bg-muted p-3 font-mono text-sm whitespace-pre"
        >
          <code>{part.text}</code>
        </pre>
      );
    case "image": {
      const src = look.ownSite ? sitePath(part.href) : null;
      if (!src) return part.raw;
      // eslint-disable-next-line @next/next/no-img-element -- a file of our own site
      return <img src={src} alt={part.text} loading="lazy" className="max-w-full rounded-lg" />;
    }
    case "link": {
      const path = look.ownSite ? sitePath(part.href) : null;
      if (path) {
        return (
          <a href={path} className="text-primary underline underline-offset-2">
            {inside()}
          </a>
        );
      }
      const href = safeHref(part.href);
      if (!href) return part.raw;
      return (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className="text-primary underline underline-offset-2"
        >
          {inside()}
        </a>
      );
    }
    case "text":
      return "tokens" in part && part.tokens ? inside() : part.text;
    case "escape":
      return part.text;
    default:
      return part.raw;
  }
}
