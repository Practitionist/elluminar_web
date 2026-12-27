import Link from "next/link";

import { Pill } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { blockedAccounts, findAccount, runningOf } from "@/lib/auth/block-account";
import { isBlocked } from "@/lib/auth/closed-account";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { formatIstDate, formatIstDateTime } from "@/lib/ist";

import { BlockForm, UnblockButton } from "./decisions";

export const metadata = { title: "Accounts" };

/** Staff look an account up, read what still runs in it, and block it or open it again. */
export default async function AdminAccountsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  await requirePlatformAdmin();
  const { q } = await searchParams;
  const typed = typeof q === "string" ? q.trim() : "";
  const [found, blocked] = await Promise.all([typed ? findAccount(typed) : null, blockedAccounts()]);
  const running = found ? (await runningOf(found.id)).filter((group) => group.items.length > 0) : [];

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">Accounts</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Block an account, or open it again. A blocked person is signed out everywhere and leaves all chats. They get an email
          with the reason and how to object.
        </p>
      </div>
      <form className="flex flex-wrap items-end gap-2">
        <div className="space-y-1.5">
          <Label htmlFor="account-q">Email address or id of the account</Label>
          <Input id="account-q" name="q" defaultValue={typed} className="w-80 max-w-full" />
        </div>
        <Button type="submit" variant="outline">
          Find
        </Button>
      </form>
      {typed && !found ? <p className="text-sm text-muted-foreground">There is no such account.</p> : null}

      {found ? (
        <section className="space-y-4 rounded-2xl border border-border p-5 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-extrabold break-words">{found.name}</h2>
            {isBlocked(found) ? <Pill tone="destructive">blocked</Pill> : <Pill tone="success">open</Pill>}
          </div>
          <p className="break-words text-muted-foreground">
            {found.email}. Account since {formatIstDate(found.createdAt)}.
          </p>
          <div className="space-y-3">
            <h3 className="font-extrabold">What still runs</h3>
            {running.length === 0 ? (
              <p>Nothing that needs a decision.</p>
            ) : (
              <p className="font-semibold">
                A block ends none of this and refunds nothing. Decide about each of these yourself.
              </p>
            )}
            {running.map((group) => (
              <div key={group.what}>
                <h4 className="font-semibold">
                  {group.what} ({group.items.length})
                </h4>
                <p className="text-muted-foreground">{group.todo}</p>
                <ul className="mt-1 list-disc space-y-1 pl-5">
                  {group.items.map((item) => (
                    <li key={item.id} className="break-words">
                      {item.href ? (
                        <Link href={item.href} className="underline underline-offset-4">
                          {item.text}
                        </Link>
                      ) : (
                        item.text
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          {isBlocked(found) ? (
            <div className="space-y-3 border-t border-border pt-4">
              <p className="break-words">
                <span className="font-semibold">Why it is blocked:</span> {found.banReason ?? "No reason is stored."}
                {found.banExpires ? ` Until ${formatIstDateTime(found.banExpires)}.` : ""}
              </p>
              <UnblockButton userId={found.id} />
            </div>
          ) : found.role === "USER" ? (
            <BlockForm userId={found.id} />
          ) : (
            <p className="border-t border-border pt-4">
              This account belongs to our own team and can&apos;t be blocked here. Take the role away first.
            </p>
          )}
        </section>
      ) : null}

      <section className="space-y-3">
        <h2 className="text-base font-extrabold">Blocked accounts</h2>
        {blocked.length === 0 ? <p className="text-sm text-muted-foreground">None.</p> : null}
        <ul className="space-y-2 text-sm">
          {blocked.map((person) => (
            <li key={person.id} className="rounded-2xl border border-border px-4 py-3 break-words">
              <Link href={`/admin/accounts?q=${person.id}`} className="font-bold hover:underline">
                {person.name}
              </Link>{" "}
              <span className="text-muted-foreground">{person.banReason}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
