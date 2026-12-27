import Link from "next/link";

import { hasPassword } from "@/lib/auth/confirm-person";
import { requireUser } from "@/lib/auth/session";
import { isRecentSignIn } from "@/lib/auth/two-factor";
import { db } from "@/lib/db";
import { formatIstDate, formatIstDateTime } from "@/lib/ist";
import { findBlockers } from "@/lib/privacy/blockers";
import { dataRequestsOn, mayDownload, OPEN_REQUESTS } from "@/lib/privacy/requests";
import { BLOCKER_TEXT, ERASE_WAIT_DAYS, ERASED, KEPT } from "@/lib/privacy/words";

import { AccountSection } from "../section";
import { DownloadForm } from "./download-form";
import { EraseForm } from "./erase-form";
import { StopErasureButton } from "./stop-erasure-button";

export const metadata = { title: "Your data" };

/** What the person asked for, in words for them. */
const ASKED = {
  EXPORT: "A copy of your data",
  CORRECT: "A correction",
  ERASE: "Erasure of your account",
} as const;
const ENDED = { DONE: "done", WITHDRAWN: "stopped by you", REFUSED: "refused" } as const;

const Complaints = ({ children }: { children: React.ReactNode }) => (
  <Link href="/complaints" className="font-semibold text-primary hover:underline">
    {children}
  </Link>
);

const List = ({ items }: { items: readonly string[] }) => (
  <ul className="mt-1 list-disc space-y-1 pl-5">
    {items.map((item) => (
      <li key={item}>{item}</li>
    ))}
  </ul>
);

export default async function DataPage() {
  const { user, session } = await requireUser("/account/data");
  const [isOn, canDownload, needsPassword, requests, blockers] = await Promise.all([
    dataRequestsOn(),
    mayDownload(user.id),
    hasPassword(user.id),
    db.privacyRequest.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 20 }),
    findBlockers(db, user.id),
  ]);
  const open = requests.filter((r) => OPEN_REQUESTS.some((status) => status === r.status));
  const erasure = open.find((r) => r.kind === "ERASE");
  const waiting = open.filter((r) => r.kind !== "ERASE");
  const past = requests.filter((r) => !open.includes(r));
  const canConfirm = needsPassword || isRecentSignIn(session);
  const signInAgain = (
    <p className="text-sm font-semibold">
      To do this, sign out, sign in with Google again, and come back within 15 minutes.
    </p>
  );
  const obstacles = blockers.map((b) => BLOCKER_TEXT[b]);

  return (
    <>
      {erasure ? (
        <AccountSection title="Your account will be erased">
          <p className="text-sm">
            You asked for it on {formatIstDate(erasure.createdAt)}.{" "}
            {erasure.status === "WAITING_PERIOD"
              ? `It happens after ${formatIstDateTime(erasure.startsAt!)}. Until then you can stop it.`
              : "The waiting time is over. It happens as soon as nothing is in the way. Until then you can stop it."}
          </p>
          {obstacles.length > 0 ? (
            <div className="text-sm">
              <p className="font-semibold">These must end first. We look again every day.</p>
              <List items={obstacles} />
            </div>
          ) : null}
          <p className="text-sm text-muted-foreground">
            {erasure.removeCertificates
              ? "Your certificates are deleted too."
              : "Your certificates stay valid, without your name."}{" "}
            {erasure.keepReviews
              ? "Your reviews stay without your name, and their text stays as you wrote it."
              : "Your reviews are deleted."}
          </p>
          <StopErasureButton />
        </AccountSection>
      ) : null}

      <AccountSection
        title="Get a copy of your data"
        description="One file with everything you gave us and what we hold about you. It opens in any text editor."
      >
        {!canDownload ? (
          <p className="text-sm">
            Write to us on the <Complaints>complaints page</Complaints> and choose &ldquo;My personal data or my
            account&rdquo;. You get an answer within one month.
          </p>
        ) : canConfirm ? (
          <>
            <p className="text-sm text-muted-foreground">
              Names of other people, notes of our staff and passwords are left out. Links to your files work for one hour.
              Keep the file safe: whoever has it can read all of it.
            </p>
            <DownloadForm needsPassword={needsPassword} />
          </>
        ) : (
          signInAgain
        )}
      </AccountSection>

      <AccountSection title="Correct your data">
        <p className="text-sm">
          You can change your name and phone number on the{" "}
          <Link href="/account" className="font-semibold text-primary hover:underline">
            Profile
          </Link>{" "}
          page and your address on the{" "}
          <Link href="/account/email" className="font-semibold text-primary hover:underline">
            Email
          </Link>{" "}
          page. For anything else, write to us on the <Complaints>complaints page</Complaints>.
        </p>
        {waiting.length > 0 ? (
          <List items={waiting.map((r) => `${ASKED[r.kind]}: asked for on ${formatIstDate(r.createdAt)}, done by ${formatIstDate(r.dueAt)}.`)} />
        ) : null}
      </AccountSection>

      {erasure ? null : (
        <AccountSection title="Erase your account">
          {!isOn ? (
            <p className="text-sm">
              Write to us on the <Complaints>complaints page</Complaints> and choose &ldquo;My personal data or my
              account&rdquo;. You get an answer within one month.
            </p>
          ) : (
            <>
              <div className="text-sm">
                <p className="font-semibold">What goes</p>
                <List items={ERASED} />
              </div>
              <div className="text-sm">
                <p className="font-semibold">What stays, and why</p>
                <List items={KEPT} />
              </div>
              <p className="text-sm">
                It happens {ERASE_WAIT_DAYS} days after you ask, so that you can still change your mind. You can sign up
                again with the same email address afterwards, but you start as a new person.
              </p>
              {obstacles.length > 0 ? (
                <div className="rounded-xl border border-border bg-muted/40 p-4 text-sm">
                  <p className="font-semibold">Something has to end first</p>
                  <List items={obstacles} />
                  {blockers.includes("STAFF_ACCOUNT") ? null : (
                    <p className="mt-2">You can ask now. We erase the account once nothing is in the way any more.</p>
                  )}
                </div>
              ) : null}
              {blockers.includes("STAFF_ACCOUNT") ? null : canConfirm ? (
                <EraseForm needsPassword={needsPassword} />
              ) : (
                signInAgain
              )}
            </>
          )}
        </AccountSection>
      )}

      {past.length > 0 ? (
        <AccountSection title="Earlier requests">
          <ul className="divide-y divide-border">
            {past.map((r) => (
              <li key={r.id} className="space-y-1 py-3 text-sm">
                <div className="font-bold">
                  {ASKED[r.kind]}: {ENDED[r.status as keyof typeof ENDED]}
                </div>
                <div className="text-xs text-muted-foreground">{formatIstDateTime(r.completedAt!)}</div>
                {r.outcomeNote ? <p>{r.outcomeNote}</p> : null}
              </li>
            ))}
          </ul>
        </AccountSection>
      ) : null}
    </>
  );
}
