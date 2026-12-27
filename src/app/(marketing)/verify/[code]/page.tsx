import type { Metadata } from "next";
import { ShieldCheck, ShieldX } from "lucide-react";
import Link from "next/link";

import { Pill } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { getSession } from "@/lib/auth/session";
import { BRAND } from "@/lib/brand";
import { credentialMetadata } from "@/lib/seo/credential";
import { loadPublicCredential, type PublicCredential } from "@/lib/credentials/public-view";
import { db } from "@/lib/db";
import { formatIstDate } from "@/lib/ist";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ code: string }>;
}): Promise<Metadata> {
  const { code } = await params;
  return credentialMetadata("Credential verification", code, "");
}

function initialsOf(name: string) {
  return (
    name
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? "")
      .join("") || "•"
  );
}

export default async function VerifyCodePage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const credential = await loadPublicCredential(decodeURIComponent(code));

  if (!credential) {
    return (
      <div className="mx-auto max-w-lg px-4 py-24 text-center">
        <h1 className="font-display text-3xl font-medium tracking-tight">
          Not found
        </h1>
        <p className="mt-3 text-muted-foreground">
          No credential matches that code. Check for typos — codes look like
          XXXX-XXXX-XXXX.
        </p>
        <Button
          render={<Link href="/verify" />}
          variant="outline"
          className="mt-6 rounded-full"
        >
          Try another code
        </Button>
      </div>
    );
  }

  const { revoked, project } = credential;
  // Offered to its holder only: for everyone else this page is as it was.
  const userId = (await getSession())?.user.id;
  const own =
    !revoked &&
    userId !== undefined &&
    (await db.credential.count({ where: { verificationCode: credential.code, userId } })) > 0;

  const kindLabel =
    credential.kind === "PROJECT"
      ? "Project credential"
      : credential.kind === "PROGRAM"
        ? "Program certificate"
        : "Certificate of completion";

  const issuedLong = formatIstDate(credential.issuedAt, { dateStyle: "long" });

  return (
    <div className="mx-auto max-w-3xl px-4 py-12">
      {/* Verdict banner */}
      {revoked ? (
        <div className="flex items-center gap-4 rounded-2xl border border-destructive/20 bg-destructive-subtle px-5 py-4 sm:px-6">
          <span className="inline-flex size-12 shrink-0 items-center justify-center rounded-full bg-destructive text-destructive-foreground">
            <ShieldX className="size-6" />
          </span>
          <div className="flex-1">
            <div className="text-lg font-extrabold text-destructive-subtle-foreground">
              Credential revoked — {formatIstDate(revoked.at, { dateStyle: "long" })}
            </div>
            <div className="text-xs font-semibold text-destructive-subtle-foreground/80">
              {revoked.refunded ? "The purchase behind it was refunded. " : ""}It no longer certifies anything.
            </div>
          </div>
          <span className="hidden rounded-lg border border-destructive/20 bg-card px-3 py-1.5 font-mono text-sm font-semibold text-destructive-subtle-foreground sm:inline">
            {credential.code}
          </span>
        </div>
      ) : (
        <div className="flex items-center gap-4 rounded-2xl border border-success/20 bg-success-subtle px-5 py-4 sm:px-6">
          <span className="inline-flex size-12 shrink-0 items-center justify-center rounded-full bg-success text-success-foreground">
            <ShieldCheck className="size-6" />
          </span>
          <div className="flex-1">
            <div className="text-lg font-extrabold text-success-subtle-foreground">
              Valid credential
            </div>
            <div className="text-xs font-semibold text-success-subtle-foreground/80">
              Issued {issuedLong} · not revoked · checked just now
            </div>
          </div>
          <span className="hidden rounded-lg border border-success/20 bg-card px-3 py-1.5 font-mono text-sm font-semibold text-success-subtle-foreground sm:inline">
            {credential.code}
          </span>
        </div>
      )}

      {/* Credential card */}
      <div className="mt-5 overflow-hidden rounded-3xl border border-border bg-card p-6 sm:p-8">
        <div className="text-xs font-extrabold tracking-wider text-muted-foreground uppercase">
          {kindLabel}
        </div>
        <div className="mt-4 flex items-center gap-4">
          <span className="inline-flex size-14 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-lg font-extrabold text-primary-subtle-foreground">
            {initialsOf(credential.holderName)}
          </span>
          <div>
            <div className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
              {credential.holderName}
            </div>
            <div className="text-sm font-semibold text-muted-foreground">
              {credential.title}
            </div>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap gap-2">
          {credential.grade ? (
            <Pill tone="distinction">
              {project ? `Overall result ${credential.grade}` : `★ ${credential.grade}`}
            </Pill>
          ) : null}
          <Pill tone="neutral">Issued by {credential.issuer}</Pill>
          <Pill tone="neutral">{issuedLong}</Pill>
        </div>

        {project ? <ProjectProof project={project} /> : null}
      </div>

      {own ? (
        <div className="mt-4 text-center">
          <Button render={<Link href={`/verify/${credential.code}/certificate`} />} className="rounded-full">
            Print your certificate
          </Button>
        </div>
      ) : null}

      <p className="mt-4 text-center text-xs font-semibold text-muted-foreground">
        This page shows what {BRAND.name} has on record for this code right now.
        A copy or a screenshot can be out of date.
      </p>
    </div>
  );
}

/** What was built, how it scored and who marked it. */
function ProjectProof({ project }: { project: NonNullable<PublicCredential["project"]> }) {
  return (
    <>
      {project.brief ? (
        <section className="mt-7 border-t border-border pt-6">
          <h2 className="text-sm font-extrabold">What the project asked for</h2>
          <p className="mt-2 text-sm text-muted-foreground">{project.brief}</p>
        </section>
      ) : null}

      <section className="mt-7 border-t border-border pt-6">
        <h2 className="text-sm font-extrabold">How the work was marked</h2>
        {project.scoresHidden ? (
          <p className="mt-2 text-sm text-muted-foreground">
            Passed. The holder has chosen not to show the scores on this page.
          </p>
        ) : project.criteria.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            Passed. No score for each criterion is on record for this project.
          </p>
        ) : null}
        {project.criteria.length > 0 ? (
          <ul className="mt-3 divide-y divide-border text-sm">
            {project.criteria.map((c) => (
              <li key={c.id} className="flex items-baseline justify-between gap-4 py-2.5">
                <span>
                  <span className="font-bold">{c.name}</span>{" "}
                  <span className="text-muted-foreground">
                    counts for {c.weightBps / 100}%
                  </span>
                </span>
                {c.score ? (
                  <span className="shrink-0 text-right">
                    {c.score.level ? (
                      <span className="text-muted-foreground">{c.score.level} · </span>
                    ) : null}
                    <span className="font-extrabold tabular-nums">{c.score.percent}</span>
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <section className="mt-6 rounded-2xl bg-muted/60 px-4 py-3 text-sm">
        <p className="font-bold">
          {project.mentorName
            ? `Final marking by ${project.mentorName}, mentor`
            : `Final marking by a mentor approved by ${BRAND.name}`}
          {project.markedAt ? `, ${formatIstDate(project.markedAt, { dateStyle: "long" })}` : ""}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          The project includes {project.includedReviews} mentor reviews. The last one is always the
          final marking.
        </p>
      </section>
    </>
  );
}
