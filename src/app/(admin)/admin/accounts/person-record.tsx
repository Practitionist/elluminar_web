import Link from "next/link";

import { Pill } from "@/components/shared";
import { ORGANIZATION_ROLE_LABEL } from "@/lib/auth/roles";
import { type personRecord, SHOWN } from "@/lib/auth/find-person";
import { canStartRefund } from "@/lib/commerce/refund-request";
import { COMPLAINT_KINDS } from "@/lib/complaints/kinds";
import { REFUND_REVOKE_REASON } from "@/lib/credentials/revoke";
import { formatIstDate } from "@/lib/ist";
import { formatMoney } from "@/lib/money";

import { StartRefund } from "../orders/start-refund";
import { GiveBackButton, TakeBackForm } from "./certificate-decisions";

const words = (state: string) => state.toLowerCase().replace(/_/g, " ");

/** One kind of thing the person has. */
function Group({ title, rows }: { title: string; rows: Array<{ id: string; content: React.ReactNode }> }) {
  return (
    <div className="space-y-1.5">
      <h3 className="font-extrabold">
        {title} ({rows.length === SHOWN ? `the newest ${SHOWN}` : rows.length})
      </h3>
      <ul className="list-disc space-y-1.5 pl-5">
        {rows.map((row) => (
          <li key={row.id} className="break-words">
            {row.content}
          </li>
        ))}
      </ul>
    </div>
  );
}

const linked = "underline underline-offset-4";

/** What helps to answer this person, with links to the pages where staff act. `own`: staff look at themselves. */
export function PersonRecord({ record, own }: { record: Awaited<ReturnType<typeof personRecord>>; own: boolean }) {
  return (
    <div className="space-y-5 border-t border-border pt-4">
      <Group
        title="Orders"
        rows={record.orders.map((o) => ({
          id: o.id,
          content: (
            <>
              <Link href={`/admin/orders?q=${o.orderNo}`} className={linked}>
                #{o.orderNo}
              </Link>
              , {formatIstDate(o.createdAt)}: {o.items.map((i) => i.title).join(", ")}. {formatMoney(o.totalMinor)},{" "}
              {words(o.status)}.
              {o.refunds.length > 0 ? (
                <>
                  {" "}
                  <Link href="/admin/refunds" className={linked}>
                    Refunds
                  </Link>
                  : {o.refunds.map((r) => (
                    <span key={r.id} className="block">
                      {r.status === "REJECTED" ? "refused" : words(r.status)}.
                      {r.refusalReason ? ` What the person reads: ${r.refusalReason}` : ""}
                    </span>
                  ))}
                </>
              ) : null}
              {own
                ? null
                : o.items.filter(canStartRefund).map((i) => (
                    <span key={i.id} className="mt-1 flex flex-wrap items-center gap-2">
                      {o.items.length > 1 ? <span>{i.title}</span> : null}
                      <StartRefund orderItemId={i.id} title={i.title} isProject={i.productType === "PROJECT"} />
                    </span>
                  ))}
            </>
          ),
        }))}
      />
      <Group
        title="Courses"
        rows={record.enrollments.map((e) => ({
          id: e.id,
          content: `${e.course.product.title}${e.cohort ? `, ${e.cohort.name}` : ""}, since ${formatIstDate(e.activatedAt)}. ${
            e.completedAt ? `Finished ${formatIstDate(e.completedAt)}` : `${Math.round(e.progressBps / 100)}% done`
          }, access ${e.open ? "open" : "ended"}.${
            e.cohort?.status === "CANCELLED"
              ? ` The cohort was cancelled${e.cohort.cancelReason ? `: ${e.cohort.cancelReason}` : "."}`
              : ""
          }`,
        }))}
      />
      <Group
        title="Projects"
        rows={record.runs.map((r) => ({
          id: r.id,
          content: (
            <>
              <Link href="/admin/projects" className={linked}>
                {r.project.product.title}
              </Link>
              , {words(r.status)}
              {r.dueAt ? `, due ${formatIstDate(r.dueAt)}` : ""}.
            </>
          ),
        }))}
      />
      <Group
        title="Certificates"
        rows={record.certificates.map((c) => ({
          id: c.id,
          content: (
            <div className="space-y-2">
              <p className="flex flex-wrap items-center gap-2">
                <span>
                  {c.title} ({words(c.kind)}), issued {formatIstDate(c.issuedAt)},{" "}
                  <Link href={`/verify/${c.verificationCode}`} className={linked}>
                    {c.verificationCode}
                  </Link>
                </span>
                {c.revokedAt ? (
                  <Pill tone="destructive">revoked {formatIstDate(c.revokedAt)}</Pill>
                ) : (
                  <Pill tone="success">valid</Pill>
                )}
              </p>
              {c.revokedAt ? <p className="whitespace-pre-line">{c.revokeReason ?? "No reason is stored."}</p> : null}
              {own ? null : !c.revokedAt ? (
                <TakeBackForm credentialId={c.id} />
              ) : c.revokeReason !== REFUND_REVOKE_REASON ? (
                <GiveBackButton credentialId={c.id} />
              ) : null}
            </div>
          ),
        }))}
      />
      <Group
        title="Complaints"
        rows={record.complaints.map((c) => ({
          id: c.id,
          content: (
            <>
              <Link href="/admin/complaints" className={linked}>
                {c.number}
              </Link>
              , {formatIstDate(c.createdAt)}: {COMPLAINT_KINDS[c.kind]}, {words(c.status)}.
              {c.userId ? "" : " Sent without signing in, so it may be from somebody else who typed this address."}
            </>
          ),
        }))}
      />
      <Group
        title="Memberships they pay for"
        rows={record.plans.map((p) => ({
          id: p.id,
          content: `${p.plan.product.title}, ${words(p.status)}${
            p.currentPeriodEnd ? `, paid until ${formatIstDate(p.currentPeriodEnd)}` : ""
          }${p.cancelAtPeriodEnd ? ", ends then" : ""}.`,
        }))}
      />
      <Group
        title="Organisations"
        rows={record.organizations.map((m) => ({
          id: m.id,
          content: `${m.organization.displayName}, ${ORGANIZATION_ROLE_LABEL[m.role]}, ${words(m.status)}.`,
        }))}
      />
    </div>
  );
}
