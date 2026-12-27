import { describe, expect, it } from "vitest";

import {
  acceptLinkToken,
  isAcceptLinkFor,
  isOpenLinkFor,
  linkedInvitationId,
  openLinkToken,
  readStopLink,
  stopLinkToken,
  withInvitationLinks,
} from "@/lib/enterprise/invitation-links";
import { acceptInvitationSchema } from "@/lib/validation/tenant";

const invitation = { id: "0190a000-0000-7000-8000-000000000001", tokenHash: "a".repeat(64) };
const other = { id: "0190a000-0000-7000-8000-000000000002", tokenHash: "b".repeat(64) };

describe("the links in a reminder", () => {
  it("open the one invitation they were made for", () => {
    const token = acceptLinkToken(invitation);
    expect(acceptInvitationSchema.safeParse({ token }).success).toBe(true);
    expect(linkedInvitationId(token)).toBe(invitation.id);
    expect(isAcceptLinkFor(token, invitation)).toBe(true);
    expect(isAcceptLinkFor(token, other)).toBe(false);
    expect(isAcceptLinkFor(token.replace(invitation.id, other.id), other)).toBe(false);
  });

  it("stop working when the invitation is sent again", () => {
    expect(isAcceptLinkFor(acceptLinkToken(invitation), { ...invitation, tokenHash: "c" })).toBe(false);
  });

  it("do one thing each: the stop link accepts nothing and the accept link stops nothing", () => {
    expect(readStopLink(stopLinkToken(invitation.id))).toBe(invitation.id);
    expect(isAcceptLinkFor(stopLinkToken(invitation.id), invitation)).toBe(false);
    expect(readStopLink(acceptLinkToken(invitation))).toBeNull();
  });

  it("tell a link that the app made from one that was in an email", () => {
    const token = openLinkToken(invitation);
    expect(acceptInvitationSchema.safeParse({ token }).success).toBe(true);
    expect(isOpenLinkFor(token, invitation)).toBe(true);
    expect(isOpenLinkFor(token, { ...invitation, tokenHash: "c" })).toBe(false);
    expect(isAcceptLinkFor(token, invitation)).toBe(false);
    expect(isOpenLinkFor(acceptLinkToken(invitation), invitation)).toBe(false);
  });

  it.each(["", ".", invitation.id, `${invitation.id}.`, `${invitation.id}.forged`, "x.y", `${stopLinkToken(invitation.id)}.z`])(
    "refuses %j",
    (token) => {
      expect(readStopLink(token)).toBeNull();
      expect(isAcceptLinkFor(token, invitation)).toBe(false);
    },
  );

  it("an invitation's own token is never read as a signed link", () => {
    expect(linkedInvitationId("k".repeat(43))).toBeNull();
  });

  it("are the same at every attempt, so a retry is recognised", () => {
    const text = withInvitationLinks("Hello", invitation);
    expect(text).toBe(withInvitationLinks("Hello", invitation));
    expect(text.match(/https?:\/\/\S+/g)).toHaveLength(2);
  });
});
