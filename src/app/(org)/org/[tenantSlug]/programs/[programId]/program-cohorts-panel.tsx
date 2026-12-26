"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { bulkEnrollSeats, moveSeatToCohort, upsertProgramCohort } from "@/actions/program";
import { Pill, type PillTone } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatIstDate } from "@/lib/ist";

type CohortRow = {
  id: string;
  name: string;
  status: string;
  startsAt: string | null;
  endsAt: string | null;
  capacity: number | null;
  enrolled: number;
};

/** `cohortId` is the cohort the seat is enrolled in, if any: a seat has one enrolment per program. */
type Seat = { id: string; label: string; cohortId: string | null };

const COHORT_STATUS_TONE: Record<string, PillTone> = {
  DRAFT: "neutral",
  OPEN: "info",
  RUNNING: "info",
  COMPLETED: "success",
  CANCELLED: "destructive",
};

export function ProgramCohortsPanel({
  tenantSlug,
  programId,
  cohorts,
  activatedSeats,
}: {
  tenantSlug: string;
  programId: string;
  cohorts: CohortRow[];
  activatedSeats: Seat[];
}) {
  return (
    <div className="rounded-2xl border border-border bg-card p-5">
      <div className="flex items-center justify-between">
        <div className="text-base font-extrabold">Cohorts</div>
        <CohortDialog tenantSlug={tenantSlug} programId={programId} />
      </div>
      <div className="mt-4 space-y-2">
        {cohorts.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No cohorts yet — a cohort is a scheduled run of this program.
          </p>
        ) : (
          cohorts.map((c) => (
            <div
              key={c.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border px-3 py-2 text-sm"
            >
              <div>
                <span className="font-bold">{c.name}</span>
                <span className="text-muted-foreground">
                  {" "}
                  · {c.enrolled}
                  {c.capacity ? `/${c.capacity}` : ""} enrolled
                  {c.startsAt
                    ? ` · ${formatIstDate(new Date(c.startsAt))}`
                    : ""}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Pill tone={COHORT_STATUS_TONE[c.status] ?? "neutral"}>
                  {c.status.toLowerCase()}
                </Pill>
                <MoveSeatDialog
                  tenantSlug={tenantSlug}
                  programCohortId={c.id}
                  seats={activatedSeats.filter((s) => s.cohortId && s.cohortId !== c.id)}
                  cohortNames={new Map(cohorts.map((x) => [x.id, x.name]))}
                />
                <EnrollSeatsDialog
                  tenantSlug={tenantSlug}
                  programCohortId={c.id}
                  seats={activatedSeats.filter((s) => !s.cohortId || s.cohortId === c.id)}
                />
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function CohortDialog({
  tenantSlug,
  programId,
}: {
  tenantSlug: string;
  programId: string;
}) {
  const [open, setOpen] = useState(false);
  const { execute, isPending } = useAction(upsertProgramCohort, {
    onSuccess: () => {
      toast.success("Cohort saved");
      setOpen(false);
    },
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button variant="outline" size="sm" className="rounded-full">
            + Cohort
          </Button>
        }
      />
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New cohort</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            execute({
              tenantSlug,
              programId,
              name: String(form.get("name")),
              startsAt: form.get("startsAt") ? new Date(String(form.get("startsAt"))) : null,
              endsAt: form.get("endsAt") ? new Date(String(form.get("endsAt"))) : null,
              capacity: form.get("capacity") ? Number(form.get("capacity")) : null,
            });
          }}
          className="space-y-4"
        >
          <div className="space-y-2">
            <Label htmlFor="name">Name</Label>
            <Input id="name" name="name" required placeholder="Fall 2026" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="startsAt">Starts</Label>
              <Input id="startsAt" name="startsAt" type="date" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="endsAt">Ends</Label>
              <Input id="endsAt" name="endsAt" type="date" />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="capacity">Capacity</Label>
            <Input id="capacity" name="capacity" type="number" min={1} />
          </div>
          <Button type="submit" disabled={isPending} className="w-full rounded-full">
            {isPending ? "Saving…" : "Save cohort"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EnrollSeatsDialog({
  tenantSlug,
  programCohortId,
  seats,
}: {
  tenantSlug: string;
  programCohortId: string;
  seats: Seat[];
}) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const { execute, isPending } = useAction(bulkEnrollSeats, {
    onSuccess({ data }) {
      toast.success(`Enrolled ${data?.enrolled ?? 0} learners — courses & capstones fanned out.`);
      if (data?.comingSoon.length) {
        toast.warning(
          `Not included, because it isn't available yet: ${data.comingSoon.join(", ")}. Enroll the same learners again once it is.`,
          { duration: 12_000 },
        );
      }
      if (data?.runsUsedUp.length) {
        toast.warning(
          `Not included for everyone, because your licence has already used its mentored projects: ${data.runsUsedUp.join(", ")}. Add seats to give more.`,
          { duration: 12_000 },
        );
      }
      setOpen(false);
      setSelected([]);
    },
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button size="sm" className="rounded-full" disabled={seats.length === 0}>
            Enroll seats
          </Button>
        }
      />
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Enroll activated seats</DialogTitle>
        </DialogHeader>
        <div className="max-h-64 space-y-1 overflow-y-auto rounded-xl border border-border p-2">
          {seats.map((s) => (
            <label key={s.id} className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={selected.includes(s.id)}
                onCheckedChange={(checked) =>
                  setSelected((prev) =>
                    checked ? [...prev, s.id] : prev.filter((id) => id !== s.id),
                  )
                }
              />
              {s.label}
            </label>
          ))}
        </div>
        <div className="flex items-center justify-between">
          <button
            type="button"
            className="text-xs text-muted-foreground hover:text-foreground"
            onClick={() =>
              setSelected(selected.length === seats.length ? [] : seats.map((s) => s.id))
            }
          >
            {selected.length === seats.length ? "Clear all" : "Select all"}
          </button>
          <Button
            disabled={selected.length === 0 || isPending}
            className="rounded-full"
            onClick={() => execute({ tenantSlug, programCohortId, seatIds: selected })}
          >
            {isPending ? "Enrolling…" : `Enroll ${selected.length}`}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Idempotent: re-enrolling the same learners never duplicates their
          courses or capstones.
        </p>
      </DialogContent>
    </Dialog>
  );
}

/** Moves learners in from another cohort of the program. Hidden when nobody is in one. */
function MoveSeatDialog({
  tenantSlug,
  programCohortId,
  seats,
  cohortNames,
}: {
  tenantSlug: string;
  programCohortId: string;
  seats: Seat[];
  cohortNames: Map<string, string>;
}) {
  const [open, setOpen] = useState(false);
  const { execute, isPending } = useAction(moveSeatToCohort, {
    onSuccess: () => {
      toast.success("Moved. Their projects and progress came along.");
      setOpen(false);
    },
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  if (seats.length === 0) return null;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button size="sm" variant="outline" className="rounded-full">
            Move here
          </Button>
        }
      />
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Move a learner to this cohort</DialogTitle>
        </DialogHeader>
        <div className="max-h-64 space-y-1 overflow-y-auto rounded-xl border border-border p-2">
          {seats.map((s) => (
            <div key={s.id} className="flex items-center justify-between gap-2 text-sm">
              <span>
                {s.label}
                <span className="text-muted-foreground">
                  {" "}
                  · in {(s.cohortId && cohortNames.get(s.cohortId)) ?? "another cohort"}
                </span>
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={isPending}
                onClick={() => execute({ tenantSlug, programCohortId, seatId: s.id })}
              >
                Move
              </Button>
            </div>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          The learner keeps their projects, course access and progress.
        </p>
      </DialogContent>
    </Dialog>
  );
}
