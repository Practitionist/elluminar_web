import { ExternalLink } from "lucide-react";
import Link from "next/link";

import { formatIstDate } from "@/lib/ist";
import type { Portfolio } from "@/lib/portfolio/public-view";

import { Pill } from "./pill";

/** A person's own link. Its host is shown, because the words before it are theirs. */
function OwnLink({ url, label }: { url: string; label: string }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer nofollow ugc"
      className="inline-flex max-w-full items-center gap-1.5 text-sm font-bold text-primary hover:underline"
    >
      <ExternalLink aria-hidden className="size-3.5 shrink-0" />
      <span className="min-w-0 break-words">
        {label} <span className="font-normal text-muted-foreground">({new URL(url).hostname})</span>
      </span>
    </a>
  );
}

type Entry = Portfolio["projects"][number];

function Entries({ title, hint, entries }: { title: string; hint: string; entries: Entry[] }) {
  if (entries.length === 0) return null;
  return (
    <section className="mt-10">
      <h2 className="font-display text-2xl font-medium tracking-tight">{title}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{hint}</p>
      <ul className="mt-4 grid gap-4 sm:grid-cols-2">
        {entries.map((entry) => (
          <li key={entry.code} className="min-w-0 space-y-3 rounded-2xl border border-border bg-card p-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h3 className="min-w-0 font-extrabold break-words">{entry.title}</h3>
              {entry.result ? <Pill tone="distinction">Result {entry.result}</Pill> : null}
            </div>
            <p className="text-sm text-muted-foreground">{formatIstDate(entry.issuedAt, { dateStyle: "long" })}</p>
            <div className="flex flex-col items-start gap-2">
              {entry.workUrl ? <OwnLink url={entry.workUrl} label="See the work" /> : null}
              <Link
                href={`/verify/${entry.code}`}
                className="text-sm font-bold text-primary hover:underline"
              >
                Check the certificate
              </Link>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A portfolio as others see it. The owner's preview draws the same. */
export function PortfolioView({ portfolio }: { portfolio: Portfolio }) {
  const { name, headline, about, links, projects, certificates } = portfolio;
  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-12">
      <header className="rounded-3xl border border-border bg-card p-6 sm:p-8">
        <h1 className="font-display text-3xl font-medium tracking-tight break-words">{name}</h1>
        {headline ? <p className="mt-1 break-words text-muted-foreground">{headline}</p> : null}
        {about ? <p className="mt-5 text-sm leading-relaxed break-words whitespace-pre-line">{about}</p> : null}
        {links.length > 0 ? (
          <ul className="mt-5 flex flex-wrap gap-x-6 gap-y-2">
            {links.map((link, i) => (
              <li key={i} className="min-w-0">
                <OwnLink {...link} />
              </li>
            ))}
          </ul>
        ) : null}
      </header>
      <Entries title="Projects" hint="Passed, after a mentor marked the work." entries={projects} />
      <Entries title="Certificates" hint="For courses and programs that were finished." entries={certificates} />
      <p className="mt-10 text-center text-xs font-semibold text-muted-foreground">
        {projects.length + certificates.length > 0
          ? "Each certificate can be checked on its own page. The text and the links were added by the owner of this page, and we have not checked them."
          : "The text and the links were added by the owner of this page, and we have not checked them."}{" "}
        <Link href="/content-removal" className="underline underline-offset-4">
          Report this page
        </Link>
      </p>
    </div>
  );
}
