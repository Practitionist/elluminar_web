import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import type { NoticeChannel, NoticeChoiceSource } from "@/generated/prisma/enums";
import { consentedUserIds, withdrawConsent } from "@/lib/consent";
import { db } from "@/lib/db";
import {
  isOn,
  NOTICE_KINDS,
  type NoticeKind,
  reachesBanned,
  ruleOf,
  type StoppableEmailKind,
} from "@/lib/notices/kinds";
import { askAgain } from "@/lib/notices/settings";
import { isForeignKeyViolation } from "@/lib/prisma-error";

/** The only reader and writer of what people chose about notices and email. */

/** Nobody else is told anything, except that a few kinds reach a banned person (`evenBanned`). */
export const REACHABLE = { erasedAt: null, banned: false } as const;

/** Which of these people get this kind this way: not erased, not banned unless the kind says so, and not switched off. */
export async function whoGets(
  kind: NoticeKind,
  channel: NoticeChannel,
  userIds: string[],
  client: Prisma.TransactionClient = db,
): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  const people = await client.user.findMany({
    where: { id: { in: userIds }, ...(reachesBanned(kind) ? { erasedAt: null } : REACHABLE) },
    select: { id: true, noticePreferences: { where: { kind, channel }, select: { enabled: true } } },
  });
  const rule = ruleOf(kind, channel);
  const agreed =
    rule === "consent" ? await consentedUserIds(userIds, "MARKETING_EMAIL", client) : new Set<string>();
  return new Set(
    people
      .filter((p) => isOn(rule, { stored: p.noticePreferences[0]?.enabled, agreed: agreed.has(p.id) }))
      .map((p) => p.id),
  );
}

/** Every kind with its rules and whether this person gets it, for the account page. */
export async function loadChoices(userId: string) {
  const [stored, agreed, browsers] = await Promise.all([
    db.noticePreference.findMany({ where: { userId } }),
    consentedUserIds([userId], "MARKETING_EMAIL"),
    db.browserSubscription.count({ where: { userId } }),
  ]);
  // Without a browser that allows them, there is nothing to choose about messages there.
  const channels: NoticeChannel[] = browsers > 0 ? ["APP", "EMAIL", "BROWSER"] : ["APP", "EMAIL"];
  const read = (kind: NoticeKind, channel: NoticeChannel) => {
    const rule = ruleOf(kind, channel);
    const choice = stored.find((s) => s.kind === kind && s.channel === channel);
    return { channel, rule, on: isOn(rule, { stored: choice?.enabled, agreed: agreed.has(userId) }) };
  };
  return (Object.keys(NOTICE_KINDS) as NoticeKind[]).map((kind) => ({
    kind,
    ways: channels.map((channel) => read(kind, channel)).filter((way) => way.rule !== null),
  }));
}

/** Switches one kind on or off, one way. False when that kind cannot be switched off. */
export async function setChoice(input: {
  userId: string;
  kind: NoticeKind;
  channel: NoticeChannel;
  on: boolean;
  from: NoticeChoiceSource;
}): Promise<boolean> {
  const { on, from, ...choice } = input;
  const rule = ruleOf(choice.kind, choice.channel);
  if (rule !== "choice" && rule !== "opt-in") return false;
  // Only what differs from the default is stored.
  if (on === (rule === "choice")) await db.noticePreference.deleteMany({ where: choice });
  else {
    await db.noticePreference.createMany({
      data: { ...choice, enabled: on, changedFrom: from },
      skipDuplicates: true,
    });
  }
  if (choice.kind === "daily-summary") await askAgain(choice.userId);
  return true;
}

/** With the account of somebody who is erased. */
export async function forgetChoices(tx: Prisma.TransactionClient, userId: string) {
  await tx.noticePreference.deleteMany({ where: { userId } });
  await tx.noticeSettings.deleteMany({ where: { userId } });
}

/** Stops one kind of email for whoever a signed link names. An account that is gone gets the same answer. */
export async function stopEmail({ userId, kind }: { userId: string; kind: StoppableEmailKind }) {
  if (ruleOf(kind, "EMAIL") === "consent") {
    await withdrawConsent({ userId, purpose: "MARKETING_EMAIL" });
    return;
  }
  try {
    await setChoice({ userId, kind, channel: "EMAIL", on: false, from: "EMAIL_LINK" });
  } catch (err) {
    if (!isForeignKeyViolation(err)) throw err;
  }
}
