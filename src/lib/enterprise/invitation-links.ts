import "server-only";

import { createHmac } from "node:crypto";

import { z } from "zod";

import { env } from "@/env";
import { constantTimeEqual } from "@/lib/http-guards";
import type { StopLinks } from "@/lib/notices/stop-links";

const uuidSchema = z.uuid();

/**
 * The two links in a reminder about an invitation. Only a hash of the invitation's own token is
 * stored, so a reminder cannot repeat the first link. These are made from the invitation's id and
 * signed with the application's secret, when the email is sent; neither is stored.
 *
 * Each works for its own purpose alone. The accept link also covers the token's hash, so sending an
 * invitation again ends earlier reminders' links together with the old one.
 */
type Purpose = "accept" | "open" | "stop";
type Subject = { id: string; tokenHash: string };

function sign(purpose: Purpose, id: string, tokenHash = ""): string {
  return createHmac("sha256", env.BETTER_AUTH_SECRET)
    .update(`invitation-${purpose}:${id}:${tokenHash}`)
    .digest("base64url");
}

/** The id a signed link names, before its signature is checked; null for any other text. */
export function linkedInvitationId(token: string): string | null {
  const [id = "", mac, ...rest] = token.split(".");
  return mac && rest.length === 0 && uuidSchema.safeParse(id).success ? id : null;
}

export const acceptLinkToken = ({ id, tokenHash }: Subject) =>
  `${id}.${sign("accept", id, tokenHash)}`;

export const isAcceptLinkFor = (token: string, { id, tokenHash }: Subject) =>
  constantTimeEqual(token, acceptLinkToken({ id, tokenHash }));

/**
 * The link the app itself makes for someone whose confirmed address is the invited one. It proves nothing about the
 * mailbox, so unlike an emailed link it ends for that account when its address changes.
 */
export const openLinkToken = ({ id, tokenHash }: Subject) => `${id}.${sign("open", id, tokenHash)}`;

export const isOpenLinkFor = (token: string, { id, tokenHash }: Subject) =>
  constantTimeEqual(token, openLinkToken({ id, tokenHash }));

export const stopLinkToken = (id: string) => `${id}.${sign("stop", id)}`;

/** The invitation a "stop" link is for, or null when we did not make the link. */
export function readStopLink(token: string): string | null {
  const id = linkedInvitationId(token);
  return id && constantTimeEqual(token, stopLinkToken(id)) ? id : null;
}

/** For the mail program's own button. The text has the link to the page already (`withInvitationLinks`). */
export const invitationStopLinks = (id: string): StopLinks => ({
  page: null,
  oneClick: `${env.NEXT_PUBLIC_APP_URL}/api/invitation-reminders?token=${stopLinkToken(id)}`,
});

/** A stored reminder with its links, which are the same each time it is tried. */
export function withInvitationLinks(text: string, invitation: Subject): string {
  const app = env.NEXT_PUBLIC_APP_URL;
  return [
    text,
    `Read the invitation, and accept or decline it: ${app}/accept-invitation/${acceptLinkToken(invitation)}`,
    `This isn't for you, or you want no more reminders? ${app}/invitation-reminders/${stopLinkToken(invitation.id)}`,
  ].join("\n\n");
}
