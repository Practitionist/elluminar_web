import Link from "next/link";

import { BarTable } from "@/components/shared/bar-table";
import { LEAST_PEOPLE, type Shown, type ShownBar } from "@/lib/numbers/threshold";

/** The pages with a course's or a project's numbers. They get only what `src/lib/numbers/threshold.ts` lets through. */

export function NumbersHeading({ title, back }: { title: string; back: string }) {
  return (
    <div>
      <Link href={back} className="text-sm font-semibold underline underline-offset-4">
        Back to editing
      </Link>
      <h1 className="mt-2 font-display text-2xl font-medium tracking-tight break-words sm:text-3xl">
        Numbers: {title}
      </h1>
      <p className="mt-1 text-sm text-muted-foreground">
        How it goes for everyone together. We show groups of five and nothing about fewer than {LEAST_PEOPLE} people, so
        that nobody can be recognised. Everyone who ever joined counts, also people who left, got their money back or
        came through a college or company. Your own team and our staff don&apos;t.
      </p>
    </div>
  );
}

export function TooFew() {
  return (
    <p className="rounded-2xl border border-border bg-card p-6 text-sm text-muted-foreground">
      Fewer than {LEAST_PEOPLE} people have joined so far. The numbers appear here once {LEAST_PEOPLE} have.
    </p>
  );
}

export function NumbersSection({
  title,
  means,
  columns,
  bars,
}: {
  title: string;
  /** What the numbers are, in one sentence. It names the column too. */
  means: string;
  columns: [string, string];
  bars: ShownBar[];
}) {
  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <h2 className="text-base font-extrabold break-words">{title}</h2>
      <p className="mt-1 mb-3 text-xs font-semibold text-muted-foreground">{means}</p>
      <BarTable
        caption={title}
        columns={columns}
        rows={bars.map((bar, i) => ({
          key: `${i}`,
          label: bar.label,
          share: bar.share,
          cells: [bar.people.words],
        }))}
      />
    </section>
  );
}

/** Results of a quiz, homework or project in five groups, or that there are too few. */
export function ResultsSection({
  title,
  means,
  people,
  bars,
}: {
  title: string;
  means: string;
  people: Shown;
  bars: ShownBar[];
}) {
  if (people.atLeast === 0) {
    return (
      <section className="rounded-2xl border border-border bg-card p-5">
        <h2 className="text-base font-extrabold break-words">{title}</h2>
        <p className="mt-1 text-sm text-muted-foreground">Fewer than {LEAST_PEOPLE} people have a result so far.</p>
      </section>
    );
  }
  return (
    <NumbersSection
      title={title}
      means={`${means} Results so far: ${people.words}.`}
      columns={["Result", "People"]}
      bars={bars}
    />
  );
}
