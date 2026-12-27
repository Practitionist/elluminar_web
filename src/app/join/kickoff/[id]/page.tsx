import { redirect } from "next/navigation";

import { requireUser } from "@/lib/auth/session";
import { kickoffJoinPath, resolveKickoffJoin } from "@/lib/learning/kickoff-call";
import { parseUuidParam } from "@/lib/route-params";

import { CallNotJoined } from "../../call-not-joined";

export const metadata = { title: "Join kickoff", robots: { index: false } };

/** Every Join button and calendar entry of a kickoff points here; access and time are checked on each visit. */
export default async function JoinKickoffPage({ params }: { params: Promise<{ id: string }> }) {
  const id = parseUuidParam((await params).id);
  const { user } = await requireUser(kickoffJoinPath(id));
  const result = await resolveKickoffJoin(id, user.id);
  if (result.kind === "go") redirect(result.url);
  return <CallNotJoined result={result} name="Kickoff" />;
}
