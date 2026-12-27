"use client";

import { Plus } from "lucide-react";
import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { cancelCohort, upsertCohort } from "@/actions/course";
import { Pill, type PillTone } from "@/components/shared";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatIstDate, isoDay, istDay, parseIstDayEnd, parseIstDayStart } from "@/lib/ist";

/** Days as "2027-01-10", in India. */
type CohortRow = {
  id: string;
  name: string;
  slug: string;
  startsAt: string;
  endsAt: string | null;
  lastDayToJoin: string;
  capacity: number | null;
  state: { label: string; tone: PillTone };
  hasStarted: boolean;
  /** Over or cancelled. */
  isEnded: boolean;
  cancelReason: string | null;
  seatPriceRupees: number | null;
};

const shownDay = (day: string) => formatIstDate(parseIstDayStart(day));
/** The day before this one, or nothing while the field is empty. */
const dayBefore = (day: string) => (day ? isoDay(istDay(parseIstDayStart(day)) - 1) : "");

const slugify = (v: string) =>
  v.toLowerCase().replace(/[^a-z0-9\s-]/g, "").trim().replace(/[\s_]+/g, "-").replace(/-+/g, "-").slice(0, 48);

export function CohortsPanel({
  tenantSlug,
  courseId,
  canCancel,
  cohorts,
}: {
  tenantSlug: string;
  courseId: string;
  canCancel: boolean;
  cohorts: CohortRow[];
}) {
  return (
    <div className="space-y-4">
      {cohorts.map((c) => (
        <div key={c.id} className="rounded-2xl border border-border bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-base font-extrabold">{c.name}</div>
            <div className="flex flex-wrap items-center gap-2">
              <Pill tone={c.state.tone}>{c.state.label}</Pill>
              {c.cancelReason === null && c.state.label !== "cancelled" ? (
                <CohortDialog tenantSlug={tenantSlug} courseId={courseId} cohort={c} />
              ) : null}
              {canCancel && !c.isEnded ? (
                <CancelDialog tenantSlug={tenantSlug} courseId={courseId} cohort={c} />
              ) : null}
            </div>
          </div>
          <div className="mt-2 text-sm text-muted-foreground">
            {shownDay(c.startsAt)}
            {c.endsAt ? ` → ${shownDay(c.endsAt)}` : ""}
            {c.isEnded || c.hasStarted ? "" : ` · join until ${shownDay(c.lastDayToJoin)}`}
            {c.capacity ? ` · ${c.capacity} seats` : ""}
            {c.seatPriceRupees != null ? ` · ₹${c.seatPriceRupees.toLocaleString("en-IN")}` : ""}
          </div>
          {c.cancelReason ? (
            <p className="mt-2 text-sm break-words">Cancelled: {c.cancelReason}</p>
          ) : null}
        </div>
      ))}
      <CohortDialog tenantSlug={tenantSlug} courseId={courseId} />
    </div>
  );
}

function CohortDialog({
  tenantSlug,
  courseId,
  cohort,
}: {
  tenantSlug: string;
  courseId: string;
  cohort?: CohortRow;
}) {
  const [open, setOpen] = useState(false);
  const [startsAt, setStartsAt] = useState(cohort?.startsAt ?? "");
  // The day before the start, until somebody chooses another one.
  const [lastDay, setLastDay] = useState(
    cohort && cohort.lastDayToJoin !== dayBefore(cohort.startsAt) ? cohort.lastDayToJoin : null,
  );
  const moved = cohort !== undefined && startsAt !== "" && startsAt !== cohort.startsAt;
  const { execute, isPending } = useAction(upsertCohort, {
    onSuccess: () => {
      toast.success("Cohort saved");
      setOpen(false);
    },
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const name = String(form.get("name"));
    execute({
      tenantSlug,
      courseId,
      cohortId: cohort?.id,
      name,
      slug: cohort?.slug ?? slugify(name),
      startsAt: parseIstDayStart(startsAt),
      endsAt: form.get("endsAt") ? parseIstDayEnd(String(form.get("endsAt"))) : null,
      enrollmentClosesAt: parseIstDayEnd(lastDay ?? dayBefore(startsAt)),
      capacity: form.get("capacity") ? Number(form.get("capacity")) : null,
      seatPriceRupees: form.get("seatPriceRupees")
        ? Number(form.get("seatPriceRupees"))
        : null,
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          cohort ? (
            <Button variant="outline" size="sm" className="rounded-full">
              Edit
            </Button>
          ) : (
            <Button variant="outline" className="rounded-full">
              <Plus className="size-3.5" />
              Schedule cohort
            </Button>
          )
        }
      />
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{cohort ? "Edit cohort" : "Schedule a cohort"}</DialogTitle>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="name">Name</Label>
            <Input id="name" name="name" defaultValue={cohort?.name} required />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="startsAt">Starts</Label>
              <Input
                id="startsAt"
                name="startsAt"
                type="date"
                value={startsAt}
                onChange={(e) => setStartsAt(e.target.value)}
                readOnly={cohort?.hasStarted}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="endsAt">Ends</Label>
              <Input
                id="endsAt"
                name="endsAt"
                type="date"
                min={startsAt || undefined}
                defaultValue={cohort?.endsAt ?? ""}
              />
            </div>
          </div>
          {moved ? (
            <p role="status" className="rounded-xl border border-border bg-muted px-3 py-2 text-sm">
              You are moving the start. Everybody in this cohort gets a notice and an email with the old and
              the new date. Whoever has ordered can ask for a refund until the new start, and for at least 7 days
              from now, also when the cohort starts sooner. Classes that are planned keep their times: move each one under Cohorts &amp; live sessions.
            </p>
          ) : null}
          <div className="space-y-2">
            <Label htmlFor="lastDay">Last day to join</Label>
            <Input
              id="lastDay"
              name="lastDay"
              type="date"
              value={lastDay ?? dayBefore(startsAt)}
              max={dayBefore(startsAt) || undefined}
              onChange={(e) => setLastDay(e.target.value || null)}
              aria-describedby="lastDay-hint"
              required
            />
            <p id="lastDay-hint" className="text-xs text-muted-foreground">
              Nobody can buy a seat after this day, and never once the cohort has started.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="capacity">Capacity</Label>
              <Input
                id="capacity"
                name="capacity"
                type="number"
                min={1}
                defaultValue={cohort?.capacity ?? ""}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="seatPriceRupees">Seat price (₹)</Label>
              <Input
                id="seatPriceRupees"
                name="seatPriceRupees"
                type="number"
                min={0}
                defaultValue={cohort?.seatPriceRupees ?? ""}
              />
            </div>
          </div>
          <Button type="submit" disabled={isPending} className="w-full rounded-full">
            {isPending ? "Saving…" : "Save cohort"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CancelDialog({
  tenantSlug,
  courseId,
  cohort,
}: {
  tenantSlug: string;
  courseId: string;
  cohort: CohortRow;
}) {
  const [open, setOpen] = useState(false);
  const { execute, isPending } = useAction(cancelCohort, {
    onSuccess: () => {
      toast.success("Cohort cancelled. Everybody in it has been told.");
      setOpen(false);
    },
    onError: ({ error }) =>
      toast.error(error.serverError ?? error.validationErrors?.reason?._errors?.[0] ?? "Failed"),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            className="rounded-full"
            aria-label={`Cancel cohort ${cohort.name}`}
          >
            Cancel cohort
          </Button>
        }
      />
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Cancel {cohort.name}?</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const reason = String(new FormData(e.currentTarget).get("reason"));
            execute({ tenantSlug, courseId, cohortId: cohort.id, reason });
          }}
          className="space-y-4"
        >
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            <li>Nobody can buy a seat any more, and the planned classes are called off.</li>
            <li>Everybody in it gets a notice and an email with your reason.</li>
            <li>
              Every buyer gets their money back in full, once our team has confirmed it. Whoever has finished the course
              keeps it and the certificate, and can ask for the money instead.
            </li>
            <li>This can&apos;t be undone.</li>
          </ul>
          <div className="space-y-2">
            <Label htmlFor={`reason-${cohort.id}`}>The reason, as your students read it</Label>
            <Textarea id={`reason-${cohort.id}`} name="reason" minLength={10} maxLength={500} required />
          </div>
          <Button type="submit" variant="destructive" disabled={isPending} className="w-full rounded-full">
            {isPending ? "Cancelling…" : "Cancel this cohort"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
