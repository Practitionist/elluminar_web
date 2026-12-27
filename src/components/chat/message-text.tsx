import { parseMessage } from "@/lib/chat/text";

/** A message as text, `code`, links and code blocks. Built from parts, so nothing in it can act as HTML. */
export function MessageText({ body }: { body: string }) {
  return (
    <div className="text-sm break-words whitespace-pre-wrap">
      {parseMessage(body).map((part, i) => {
        switch (part.kind) {
          case "block":
            return (
              <pre
                key={i}
                tabIndex={0}
                aria-label="Code"
                className="bg-muted my-1 max-w-full overflow-x-auto rounded-lg p-3 text-xs whitespace-pre"
              >
                <code>{part.text}</code>
              </pre>
            );
          case "code":
            return (
              <code key={i} className="bg-muted rounded px-1 py-0.5 text-xs">
                {part.text}
              </code>
            );
          case "link":
            return (
              <a
                key={i}
                href={part.text}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="text-primary break-all underline underline-offset-2"
              >
                {part.text}
              </a>
            );
          default:
            return <span key={i}>{part.text}</span>;
        }
      })}
    </div>
  );
}
