"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { writeAudit } from "@/lib/audit";
import { confirmPerson } from "@/lib/auth/confirm-person";
import { mailAnswer } from "@/lib/complaints/mail";
import { WAITING } from "@/lib/complaints/kinds";
import { db } from "@/lib/db";
import { formatIstDate, isoDay, istDay } from "@/lib/ist";
import { sendCopyLink } from "@/lib/privacy/copy-link";
import { buildCopy, copyAsText } from "@/lib/privacy/export";
import {
  assertCopyAllowed,
  dataRequestsOn,
  mailPerson,
  mayDownload,
  openErasure,
  openForStaff,
  recordCopy,
  stopErasure,
} from "@/lib/privacy/requests";
import { IDENTITY_CHECKS, type IdentityCheck } from "@/lib/privacy/words";
import { ActionError, adminActionClient, ownerActionClient, rateLimit } from "@/lib/safe-action";

/** What a person does about their own data, and what staff do with a request (ADR 0038). */

const password = z.string().max(128).optional();

const NOT_OPEN = "This is not open yet. Write to us on the complaints page, and we do it for you.";

/** Makes the copy while the person waits. It is the answer of this call: it is stored nowhere and never cached. */
export const downloadMyData = ownerActionClient
  .use(rateLimit("data-copy"))
  .inputSchema(z.object({ password }))
  .action(async ({ ctx, parsedInput }) => {
    const { id } = ctx.session.user;
    if (!(await mayDownload(id))) throw new ActionError(NOT_OPEN);
    await confirmPerson(ctx.session, parsedInput.password, "download your data");
    const now = new Date();
    await assertCopyAllowed(id, now);
    const text = copyAsText(await buildCopy(id, now));
    await recordCopy(id, now);
    revalidatePath("/account/data");
    return { filename: `my-data-${isoDay(istDay(now))}.json`, text };
  });

export const requestErasure = ownerActionClient
  .use(rateLimit("data-erasure"))
  .inputSchema(
    z.object({
      password,
      removeCertificates: z.boolean(),
      keepReviews: z.boolean(),
      understood: z.literal(true, "Tick that you understand that this can't be undone."),
    }),
  )
  .action(async ({ ctx, parsedInput }) => {
    if (!(await dataRequestsOn())) throw new ActionError(NOT_OPEN);
    await confirmPerson(ctx.session, parsedInput.password, "ask for this");
    const { startsAt, mailed } = await openErasure({
      userId: ctx.session.user.id,
      removeCertificates: parsedInput.removeCertificates,
      keepReviews: parsedInput.keepReviews,
      openedBy: null,
    });
    revalidatePath("/account/data");
    return { on: formatIstDate(startsAt), mailed };
  });

/** Works also while the switch is off, and asks for no password: stopping harms nobody. */
export const stopMyErasure = ownerActionClient.action(async ({ ctx }) => {
  await stopErasure(ctx.session.user.id);
  revalidatePath("/account/data");
  return { ok: true };
});

/**
 * Turns a complaint about personal data into a request with a deadline, and answers it. For a complaint from someone who was
 * signed in, or whose address is that of an account. The email goes to the account's own address, so whoever only typed it
 * gains nothing.
 */
export const openPrivacyRequest = adminActionClient
  .inputSchema(
    z.object({
      complaintId: z.uuid(),
      kind: z.enum(["EXPORT", "CORRECT", "ERASE"]),
      checkedWhoItIs: z.literal(true, "Make sure who is asking first."),
    }),
  )
  .action(async ({ ctx, parsedInput: { complaintId, kind } }) => {
    const staffId = ctx.session.user.id;
    const complaint = await db.complaint.findFirst({
      where: { id: complaintId, kind: "PERSONAL_DATA", status: { in: [...WAITING] } },
    });
    if (!complaint) throw new ActionError("This complaint has changed. Reload the page.");
    const userId =
      complaint.userId ??
      (await db.user.findUnique({ where: { email: complaint.email }, select: { id: true } }))?.id;
    if (!userId) throw new ActionError("No account has this address. Answer the complaint by hand.");

    const openedBy = { complaintId, staffId };
    if (kind === "ERASE") await openErasure({ userId, removeCertificates: false, keepReviews: false, openedBy });
    else await openForStaff({ kind, userId, openedBy });

    const answer = ANSWERS[kind];
    const now = new Date();
    const closed = await db.$transaction(async (tx) => {
      await tx.complaint.updateMany({
        where: { id: complaintId, status: "OPEN" },
        data: { status: "ACKNOWLEDGED", acknowledgedAt: now },
      });
      const { count } = await tx.complaint.updateMany({
        where: { id: complaintId, status: "ACKNOWLEDGED" },
        data: { status: "CLOSED", answer, closedAt: now, closedById: staffId },
      });
      if (count !== 1) return null;
      await writeAudit(tx, {
        actorId: staffId,
        actorKind: "ADMIN",
        action: "complaint.answered",
        entityType: "Complaint",
        entityId: complaintId,
        changes: [{ field: "status", before: complaint.status, after: "CLOSED" }],
      });
      return tx.complaint.findUniqueOrThrow({ where: { id: complaintId } });
    });
    const mailed = closed ? await mailAnswer(closed, now) : false;
    revalidatePath("/admin/complaints");
    revalidatePath("/admin/privacy");
    return { mailed };
  });

/** DRAFT, waiting for the owner: what the person reads as the answer to their complaint. */
const ANSWERS = {
  EXPORT:
    "You asked for a copy of your data. If you can sign in, download it on the page “Your data” in your account. If you can't, you don't have to do anything: we send a link to your copy to the email address of your account, within one month of this answer.",
  CORRECT:
    "You asked us to correct your data. We have opened a request for it and tell you when it is done. Your name, phone number and email address you can change yourself in your account.",
  ERASE:
    "You asked us to erase your account. We have opened a request for it and sent an email to the address of the account. It says when it happens and how to stop it.",
} as const;

/** The copy for somebody who can't sign in, such as a blocked person: a link to the address of the account. */
export const sendDataCopyLink = adminActionClient
  .inputSchema(
    z.object({
      requestId: z.uuid(),
      checkedBy: z.enum(Object.keys(IDENTITY_CHECKS) as [IdentityCheck, ...IdentityCheck[]]),
    }),
  )
  .action(async ({ ctx, parsedInput }) => {
    const mailed = await sendCopyLink({ ...parsedInput, staffId: ctx.session.user.id });
    revalidatePath("/admin/privacy");
    return { mailed };
  });

/** Staff finish a copy or a correction, or refuse a request with a reason. An erasure is done by the daily job alone. */
export const finishPrivacyRequest = adminActionClient
  .inputSchema(
    z.object({
      requestId: z.uuid(),
      outcome: z.enum(["DONE", "REFUSED"]),
      note: z.string().trim().min(10, "Write in a sentence what was done, or why not.").max(1000),
    }),
  )
  .action(async ({ ctx, parsedInput: { requestId, outcome, note } }) => {
    const now = new Date();
    const { user } = await db.$transaction(async (tx) => {
      const { count } = await tx.privacyRequest.updateMany({
        where: {
          id: requestId,
          status: { in: outcome === "DONE" ? ["OPEN"] : ["OPEN", "WAITING_PERIOD", "BLOCKED"] },
          erasedAt: null,
          ...(outcome === "DONE" ? { kind: { not: "ERASE" } } : {}),
        },
        data: { status: outcome, outcomeNote: note, blockedBy: [], completedAt: now, handledById: ctx.session.user.id },
      });
      if (count !== 1) throw new ActionError("This request has changed. Reload the page.");
      await writeAudit(tx, {
        actorId: ctx.session.user.id,
        actorKind: "ADMIN",
        action: outcome === "DONE" ? "privacy.done" : "privacy.refused",
        entityType: "PrivacyRequest",
        entityId: requestId,
        changes: [{ field: "status", after: outcome }],
      });
      return tx.privacyRequest.findUniqueOrThrow({
        where: { id: requestId },
        select: { user: { select: { name: true, email: true } } },
      });
    });
    const mailed = await mailPerson(
      `privacy-${outcome.toLowerCase()}/${requestId}`,
      user,
      outcome === "DONE" ? "Your request about your data is done" : "We can't do what you asked about your data",
      [
        note,
        ...(outcome === "REFUSED"
          ? ["If you don't agree, write to us on the complaints page. From 13 May 2027 you can also go to the Data Protection Board of India."]
          : []),
      ],
    );
    revalidatePath("/admin/privacy");
    return { mailed };
  });
