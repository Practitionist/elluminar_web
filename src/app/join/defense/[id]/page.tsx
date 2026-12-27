import { redirect } from "next/navigation";

import { requireUser } from "@/lib/auth/session";
import { defenseJoinPath, resolveDefenseJoin } from "@/lib/learning/defense-call";
import { parseUuidParam } from "@/lib/route-params";

import { CallNotJoined } from "../../call-not-joined";

export const metadata = { title: "Join live defense", robots: { index: false } };

/** Every Join button and calendar entry of a live defense points here; access and time are checked on each visit. */
export default async function JoinDefensePage({ params }: { params: Promise<{ id: string }> }) {
  const id = parseUuidParam((await params).id);
  const { user } = await requireUser(defenseJoinPath(id));
  const result = await resolveDefenseJoin(id, user.id);
  if (result.kind === "go") redirect(result.url);
  return <CallNotJoined result={result} name="Live defense" />;
}
