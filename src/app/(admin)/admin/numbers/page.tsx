import Link from "next/link";

import { BarTable } from "@/components/shared/bar-table";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { formatMoney } from "@/lib/money";
import { cachedMoneyByMonth } from "@/lib/numbers/money";
import { cachedSignUpPath, type PathRow } from "@/lib/numbers/path";
import { periodLabel, type PeriodUnit, timeInWords } from "@/lib/numbers/periods";
import {
  LEFT_OUT,
  MONEY,
  MONEY_IS_WHOLE,
  NOT_COUNTED,
  OTHER_WAYS,
  STEP_KEYS,
  STEPS,
  TYPICAL_TIME,
} from "@/lib/numbers/words";

export const metadata = { title: "Numbers" };

const percent = (part: number, whole: number) => (whole === 0 ? "—" : `${Math.round((part * 100) / whole)}%`);

const WAYS = ["accounts", "organization", "free"] as const;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <h2 className="text-base font-extrabold">{title}</h2>
      {children}
    </section>
  );
}

const Small = ({ children }: { children: React.ReactNode }) => (
  <p className="mt-1 mb-3 max-w-3xl text-xs font-semibold text-muted-foreground">{children}</p>
);

export default async function AdminNumbersPage({
  searchParams,
}: {
  searchParams: Promise<{ by?: string | string[] }>;
}) {
  await requirePlatformAdmin();
  const unit: PeriodUnit = (await searchParams).by === "week" ? "week" : "month";
  const [{ all, byPeriod }, money] = await Promise.all([cachedSignUpPath(unit), cachedMoneyByMonth()]);
  const base = all.steps.account.people;
  const mostPaid = money.reduce((most, m) => {
    const paid = BigInt(m.ordersMinor) + BigInt(m.chargesMinor);
    return paid > most ? paid : most;
  }, 0n);
  const cell = ({ people, seconds }: PathRow["steps"]["account"]) => (
    <>
      {people}
      {seconds === null ? null : (
        <span className="block text-xs text-muted-foreground">{timeInWords(seconds)}</span>
      )}
    </>
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">Numbers</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          From making an account to finishing something that was paid for, for people who signed up since{" "}
          {periodLabel(unit, byPeriod[0]!.firstDay).replace(/^From /, "")}. {NOT_COUNTED} The page is up to 10 minutes old.
        </p>
        <nav aria-label="Group people by" className="mt-3 flex gap-4 text-sm font-semibold">
          {(["month", "week"] as const).map((u) => (
            <Link
              key={u}
              href={u === "month" ? "/admin/numbers" : "/admin/numbers?by=week"}
              aria-current={u === unit ? "page" : undefined}
              className={u === unit ? "font-extrabold" : "underline underline-offset-4"}
            >
              By {u}
            </Link>
          ))}
        </nav>
      </div>

      <Section title="The path to the first purchase">
        <Small>
          {TYPICAL_TIME} {LEFT_OUT}
        </Small>
        <BarTable
          caption="How many people reached each step, their share of those who made an account, and the typical time"
          columns={["Step", "People", "Share", "Typical time"]}
          rows={STEP_KEYS.map((key) => {
            const { people, seconds } = all.steps[key];
            return {
              key,
              label: STEPS[key].label,
              hint: STEPS[key].means,
              share: base === 0 ? 0 : people / base,
              cells: [people, percent(people, base), seconds === null ? "—" : timeInWords(seconds)],
            };
          })}
        />
      </Section>

      <Section title="People who came another way">
        <Small>They are not mixed with the buyers. Shares are of all {all.accounts} accounts.</Small>
        <BarTable
          caption="People who came through an organisation or study only for free"
          columns={["Way", "People", "Share"]}
          rows={(["organization", "free"] as const).map((key) => ({
            key,
            label: OTHER_WAYS[key].label,
            hint: OTHER_WAYS[key].means,
            share: all.accounts === 0 ? 0 : all[key] / all.accounts,
            cells: [all[key], percent(all[key], all.accounts)],
          }))}
        />
      </Section>

      <Section title={`By the ${unit} in which people signed up`}>
        <Small>
          {OTHER_WAYS.accounts.means} Under a number stands the typical time. People of the last lines have had less time so
          far, so their later steps are lower.
        </Small>
        <Table>
          <TableCaption className="sr-only">Steps by the {unit} in which people signed up</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Signed up</TableHead>
              {[...WAYS.map((key) => OTHER_WAYS[key].label), ...STEP_KEYS.map((key) => STEPS[key].label)].map((label) => (
                <TableHead key={label} scope="col" className="min-w-24 text-right whitespace-normal">
                  {label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {byPeriod.map((row) => (
              <TableRow key={row.firstDay}>
                <TableHead scope="row">{periodLabel(unit, row.firstDay)}</TableHead>
                {WAYS.map((key) => (
                  <TableCell key={key} className="text-right align-top tabular-nums">
                    {row[key]}
                  </TableCell>
                ))}
                {STEP_KEYS.map((key) => (
                  <TableCell key={key} className="text-right align-top tabular-nums">
                    {cell(row.steps[key])}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Section>

      <Section title="Paid and given back, by month">
        <Small>{MONEY_IS_WHOLE} The bar is what was paid in the month, for orders and memberships together.</Small>
        <BarTable
          caption="Paid orders, membership payments and money given back, by month"
          columns={["Month", ...Object.values(MONEY).map((m) => m.label)]}
          rows={money.map((m) => ({
            key: m.firstDay,
            label: periodLabel("month", m.firstDay),
            share:
              mostPaid === 0n
                ? 0
                : Number(((BigInt(m.ordersMinor) + BigInt(m.chargesMinor)) * 100n) / mostPaid) / 100,
            cells: [
              m.orders,
              formatMoney(BigInt(m.ordersMinor)),
              m.charges,
              formatMoney(BigInt(m.chargesMinor)),
              formatMoney(BigInt(m.returnedMinor)),
            ],
          }))}
        />
        <dl className="mt-4 max-w-3xl space-y-2 text-xs text-muted-foreground">
          {Object.values(MONEY).map((m) => (
            <div key={m.label}>
              <dt className="inline font-bold">{m.label}: </dt>
              <dd className="inline">{m.means}</dd>
            </div>
          ))}
        </dl>
      </Section>
    </div>
  );
}
