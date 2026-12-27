import Link from "next/link";

import { env } from "@/env";
import { requireUser } from "@/lib/auth/session";
import { linkedInAddress } from "@/lib/credentials/linkedin";
import { formatIstDate } from "@/lib/ist";
import { loadOwnPortfolio } from "@/lib/portfolio/own";
import { suggestedAddress } from "@/lib/portfolio/rules";

import { PortfolioForm } from "./portfolio-form";
import { ShareForm } from "./share-form";

export const metadata = { title: "Your portfolio" };

export default async function OwnPortfolioPage() {
  const { user } = await requireUser("/learn/portfolio");
  const { profile, credentials } = await loadOwnPortfolio(user.id);
  const base = env.NEXT_PUBLIC_APP_URL;
  return (
    <div className="mx-auto w-full max-w-2xl space-y-8">
      <div>
        <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">Your portfolio</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          One page with the work you choose, to show to an employer. Nobody else sees it until you share it.
        </p>
      </div>

      {profile ? (
        <ShareForm
          key={`${profile.visibility}:${profile.inSearch}`}
          address={`${base}/p/${profile.slug}`}
          visibility={profile.visibility}
          inSearch={profile.inSearch}
        />
      ) : null}

      <PortfolioForm
        base={`${base}/p/`}
        name={user.name}
        seen={profile?.updatedAt ?? null}
        saved={{
          slug: profile?.slug ?? suggestedAddress(user.name),
          headline: profile?.headline ?? "",
          about: profile?.about ?? "",
          links: profile?.links ?? [],
          items: (profile?.items ?? []).map((i) => ({ credentialId: i.credentialId, workUrl: i.workUrl ?? "" })),
        }}
        credentials={credentials.map(({ id, kind, title, issuedAt }) => ({
          id,
          title,
          isProject: kind === "PROJECT",
          date: formatIstDate(issuedAt),
        }))}
      />

      {credentials.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-base font-extrabold">Add a certificate to LinkedIn</h2>
          <p className="text-sm text-muted-foreground">
            The link opens LinkedIn&apos;s own form. LinkedIn may leave the form empty, so copy what you need from here. We send
            nothing to LinkedIn: your browser passes these details on when you open the link, and nothing is posted before you
            save it there.
          </p>
          {credentials.map((c) => {
            const url = `${base}/verify/${c.verificationCode}`;
            return (
              <details key={c.id} className="rounded-2xl border border-border bg-card p-4 text-sm">
                <summary className="cursor-pointer font-bold break-words">{c.title}</summary>
                <dl className="mt-3 grid gap-x-4 gap-y-1.5 sm:grid-cols-[auto_1fr]">
                  {[
                    ["Name", c.title],
                    ["Issuing organization", c.issuer],
                    ["Issue date", formatIstDate(c.issuedAt, { month: "long", year: "numeric" })],
                    ["Credential ID", c.verificationCode],
                    ["Credential URL", url],
                  ].map(([label, value]) => (
                    <div key={label} className="contents">
                      <dt className="text-muted-foreground">{label}</dt>
                      <dd className="min-w-0 font-semibold break-words select-all">{value}</dd>
                    </div>
                  ))}
                </dl>
                <a
                  href={linkedInAddress({ ...c, code: c.verificationCode, url })}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-3 inline-block font-bold text-primary hover:underline"
                >
                  Open LinkedIn&apos;s form
                </a>
              </details>
            );
          })}
          <p className="text-xs text-muted-foreground">
            A certificate has its own public page, also when your portfolio is hidden.{" "}
            <Link href="/privacy" className="underline underline-offset-4">
              Privacy Policy
            </Link>
          </p>
        </section>
      ) : null}
    </div>
  );
}
