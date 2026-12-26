"use client";

import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/** `blocked` says why this mentor cannot take this run; the action checks the same rule again. */
export type MentorOption = { id: string; label: string; blocked: string | null };

export function MentorSelect({
  mentors,
  value,
  onChange,
}: {
  mentors: MentorOption[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="space-y-2">
      <Label>Mentor</Label>
      <Select value={value} onValueChange={(v) => onChange(v ?? "")}>
        <SelectTrigger>
          <SelectValue placeholder="Pick a vetted mentor">
            {(id: string) => mentors.find((m) => m.id === id)?.label ?? "Pick a vetted mentor"}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {mentors.map((m) => (
            <SelectItem key={m.id} value={m.id} disabled={m.blocked !== null}>
              {m.label}
              {m.blocked ? ` (${m.blocked})` : ""}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
