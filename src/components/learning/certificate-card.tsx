import { Award } from "lucide-react";
import Link from "next/link";

import { formatIstDate } from "@/lib/ist";

/** One of the person's certificates: its check page and, while it stands, the page to print it from. */
export function CertificateCard({
  certificate: c,
}: {
  certificate: { title: string; verificationCode: string; issuedAt: Date; revokedAt: Date | null; revokeReason?: string | null };
}) {
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-border bg-card p-4">
      <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-success-subtle text-success-subtle-foreground">
        <Award className="size-4" />
      </span>
      <div className="min-w-0">
        <div className="truncate text-sm font-extrabold">{c.title}</div>
        <div className="truncate text-xs text-muted-foreground">
          {c.revokedAt ? `Revoked ${formatIstDate(c.revokedAt)}` : `Issued ${formatIstDate(c.issuedAt)}`} ·{" "}
          <span className="font-mono">{c.verificationCode}</span>
        </div>
        {c.revokedAt && c.revokeReason ? (
          <p className="mt-1.5 text-xs break-words whitespace-pre-line">
            {c.revokeReason}
            {/[.!?…]$/.test(c.revokeReason) ? "" : "."} If you don&apos;t agree, write to us on the{" "}
            <Link href="/complaints" className="underline underline-offset-4">
              complaints page
            </Link>
            .
          </p>
        ) : null}
        <div className="mt-1.5 flex flex-wrap gap-x-4 text-xs font-bold text-primary">
          <Link href={`/verify/${c.verificationCode}`} className="hover:underline">
            Check page
          </Link>
          {c.revokedAt ? null : (
            <Link href={`/verify/${c.verificationCode}/certificate`} className="hover:underline">
              Print certificate
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
