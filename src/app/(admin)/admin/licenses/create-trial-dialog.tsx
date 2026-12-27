"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { createFreeTrial } from "@/actions/trial";
import { showActionError } from "@/app/(learn)/account/action-error";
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
import { parseIstDayEnd } from "@/lib/ist";

const SELECT = "border-border bg-background h-9 w-full rounded-lg border px-2 text-sm";

export function CreateTrialDialog({
  organizations,
  courses,
  maxStudents,
  maxDays,
}: {
  organizations: Array<{
    id: string;
    displayName: string;
    programs: Array<{ id: string; title: string }>;
    /** Trials it had before, each in one line. */
    earlierTrials: string[];
  }>;
  courses: Array<{ id: string; title: string }>;
  maxStudents: number;
  maxDays: number;
}) {
  const [open, setOpen] = useState(false);
  const [organizationId, setOrganizationId] = useState("");
  const [programId, setProgramId] = useState("");
  const { execute, isPending } = useAction(createFreeTrial, {
    onSuccess: () => {
      toast.success("The free trial is running. They can import their students now.");
      setOpen(false);
    },
    onError: showActionError,
  });
  const { programs = [], earlierTrials = [] } =
    organizations.find((o) => o.id === organizationId) ?? {};

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button className="rounded-full">+ New free trial</Button>} />
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Give a free trial</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            execute({
              organizationId,
              kind: programId ? "PROGRAM" : "CATALOG",
              programId: programId || undefined,
              courseIds: programId ? [] : form.getAll("courseIds").map(String),
              seats: Number(form.get("seats")),
              endsAt: parseIstDayEnd(String(form.get("endsAt"))),
            });
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="organizationId">College or company</Label>
            <select
              id="organizationId"
              className={SELECT}
              value={organizationId}
              onChange={(e) => {
                setOrganizationId(e.target.value);
                setProgramId("");
              }}
              required
            >
              <option value="" disabled>
                Pick one
              </option>
              {organizations.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.displayName}
                </option>
              ))}
            </select>
          </div>
          {earlierTrials.length > 0 && (
            <div className="text-sm">
              <p className="font-bold">They already had {earlierTrials.length}:</p>
              <ul className="text-muted-foreground list-disc pl-5">
                {earlierTrials.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="programId">What they try</Label>
            <select
              id="programId"
              className={SELECT}
              value={programId}
              onChange={(e) => setProgramId(e.target.value)}
            >
              <option value="">Single courses</option>
              {programs.map((p) => (
                <option key={p.id} value={p.id}>
                  Program: {p.title}
                </option>
              ))}
            </select>
          </div>
          {programId ? (
            <p className="text-muted-foreground text-xs">
              If the program has projects with a mentor, each student&apos;s project costs us the
              mentor&apos;s review fees.
            </p>
          ) : (
            <fieldset className="border-border max-h-48 space-y-1 overflow-y-auto rounded-lg border p-3 text-sm">
              <legend className="px-1 text-xs font-bold">Courses</legend>
              {courses.map((c) => (
                <label key={c.id} className="flex items-start gap-2">
                  <input type="checkbox" name="courseIds" value={c.id} className="mt-1" />
                  {c.title}
                </label>
              ))}
            </fieldset>
          )}
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="seats">Students, at most {maxStudents}</Label>
              <Input id="seats" name="seats" type="number" min={1} max={maxStudents} required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="endsAt">Last day, within {maxDays} days</Label>
              <Input id="endsAt" name="endsAt" type="date" required />
            </div>
          </div>
          <Button type="submit" disabled={isPending} className="w-full">
            {isPending ? "Saving…" : "Start the free trial"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
