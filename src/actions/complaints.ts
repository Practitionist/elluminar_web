"use server";

import { customAlphabet } from "nanoid";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { ComplaintKind } from "@/generated/prisma/enums";
import { writeAudit } from "@/lib/audit";
import { getSession } from "@/lib/auth/session";
import { complaintDeadlines, isUrgentComplaint } from "@/lib/complaints/deadlines";
import { COMPLAINT_KINDS, COMPLAINT_STATUS, WAITING } from "@/lib/complaints/kinds";
import {
  complaintCopy,
  mailAcknowledgement,
  mailAnswer,
  mailCopy,
  mailUrgentNotice,
} from "@/lib/complaints/mail";
import { db } from "@/lib/db";
import { formatIstDateTime } from "@/lib/ist";
import { nameProblem } from "@/lib/names";
import { notifyStaff } from "@/lib/observability/staff-notice";
import { ActionError, adminActionClient, openActionClient, rateLimit } from "@/lib/safe-action";

const randomPart = customAlphabet("23456789ABCDEFGHJKMNPQRSTUVWXYZ", 8);
const newNumber = () => {
  const raw = randomPart();
  return `C-${raw.slice(0, 4)}-${raw.slice(4)}`;
};

const emailSchema = z.email("Enter your email address.").max(200).toLowerCase();

/** From anyone, signed in or not, also before confirming their age: complaining is a right. */
export const submitComplaint = openActionClient
  .use(rateLimit("complaint"))
  .inputSchema(
    z.object({
      kind: z.enum(ComplaintKind),
      name: z
        .string()
        .trim()
        .superRefine((name, ctx) => {
          const problem = nameProblem(name);
          if (problem) ctx.addIssue({ code: "custom", message: problem });
        }),
      email: emailSchema,
      reference: z.string().trim().max(300).optional(),
      text: z.string().trim().min(10, "Tell us in a sentence or more what is wrong.").max(5000),
      /** Hidden from people. A program that fills in every field fills in this one too. */
      leaveEmpty: z.string().max(500).optional(),
    }),
  )
  .action(async ({ parsedInput: { leaveEmpty, reference, ...input } }) => {
    if (leaveEmpty) throw new ActionError("That could not be sent. Reload the page and try again.");
    const session = await getSession();
    const createdAt = new Date();
    const complaint = await db.$transaction(async (tx) => {
      const row = await tx.complaint.create({
        data: {
          ...input,
          number: newNumber(),
          reference: reference || null,
          userId: session?.user.id ?? null,
          // An account's address is proven; a typed one is not.
          email: session?.user.email.toLowerCase() ?? input.email,
          ...complaintDeadlines(input.kind, createdAt),
          createdAt,
        },
      });
      await notifyStaff(tx, {
        category: "COMPLAINT",
        title: `New complaint ${row.number}`,
        body: `${COMPLAINT_KINDS[row.kind]}. Confirm that you have read it by ${formatIstDateTime(row.acknowledgeBy)}, and answer by ${formatIstDateTime(row.resolveBy)}.`,
        actionUrl: "/admin/complaints",
      });
      return row;
    });
    if (isUrgentComplaint(complaint.kind)) await mailUrgentNotice(complaint);
    return {
      number: complaint.number,
      copy: complaintCopy(complaint),
      email: complaint.email,
      mailed: await mailCopy(complaint),
      /** Whether the email holds the copy, or only the number. */
      copyMailed: complaint.userId !== null,
    };
  });

/** Where a complaint stands. The number alone is not enough. */
export const findComplaint = openActionClient
  .use(rateLimit("complaint-status"))
  .inputSchema(z.object({ number: z.string().trim().toUpperCase().max(20), email: emailSchema }))
  .action(async ({ parsedInput }) => {
    const found = await db.complaint.findFirst({ where: parsedInput });
    if (!found) throw new ActionError("No complaint has that number and that email address.");
    return {
      number: found.number,
      status: COMPLAINT_STATUS[found.status],
      received: formatIstDateTime(found.createdAt),
      answerBy: found.closedAt ? null : formatIstDateTime(found.resolveBy),
      closed: found.closedAt ? formatIstDateTime(found.closedAt) : null,
      answer: found.answer,
      copy: complaintCopy(found),
    };
  });

/** Staff have read it. The law gives 48 hours for this, and less for a takedown. */
export const acknowledgeComplaint = adminActionClient
  .inputSchema(z.object({ complaintId: z.uuid() }))
  .action(async ({ parsedInput: { complaintId }, ctx }) => {
    const complaint = await db.$transaction(async (tx) => {
      const { count } = await tx.complaint.updateMany({
        where: { id: complaintId, status: "OPEN" },
        data: { status: "ACKNOWLEDGED", acknowledgedAt: new Date() },
      });
      if (count !== 1) throw new ActionError("This complaint is not waiting for that any more.");
      await writeAudit(tx, {
        actorUserId: ctx.session.user.id,
        actorKind: "ADMIN",
        action: "complaint.acknowledged",
        entityType: "Complaint",
        entityId: complaintId,
        changes: [{ field: "status", before: "OPEN", after: "ACKNOWLEDGED" }],
      });
      return tx.complaint.findUniqueOrThrow({ where: { id: complaintId } });
    });
    const mailed = await mailAcknowledgement(complaint);
    revalidatePath("/admin/complaints");
    return { mailed };
  });

/** Answers and closes a complaint. */
export const closeComplaint = adminActionClient
  .inputSchema(
    z.object({
      complaintId: z.uuid(),
      answer: z.string().trim().min(10, "Write the answer the person gets.").max(5000),
    }),
  )
  .action(async ({ parsedInput: { complaintId, answer }, ctx }) => {
    const closed = await db.$transaction(async (tx) => {
      const now = new Date();
      // An answer also confirms that it was read.
      const { count: unread } = await tx.complaint.updateMany({
        where: { id: complaintId, status: "OPEN" },
        data: { status: "ACKNOWLEDGED", acknowledgedAt: now },
      });
      const { count } = await tx.complaint.updateMany({
        where: { id: complaintId, status: "ACKNOWLEDGED" },
        data: { status: "CLOSED", answer, closedAt: now, closedById: ctx.session.user.id },
      });
      if (count !== 1) throw new ActionError("This complaint has changed. Reload the page.");
      await writeAudit(tx, {
        actorUserId: ctx.session.user.id,
        actorKind: "ADMIN",
        action: "complaint.answered",
        entityType: "Complaint",
        entityId: complaintId,
        changes: [
          { field: "status", before: unread === 1 ? "OPEN" : "ACKNOWLEDGED", after: "CLOSED" },
        ],
      });
      return tx.complaint.findUniqueOrThrow({ where: { id: complaintId } });
    });
    const mailed = await mailAnswer(closed);
    revalidatePath("/admin/complaints");
    return { mailed };
  });

/** Closes what is no complaint, one or many, without writing to anybody. */
export const closeAsSpam = adminActionClient
  .inputSchema(z.object({ complaintIds: z.array(z.uuid()).min(1, "Tick at least one.").max(50) }))
  .action(async ({ parsedInput, ctx }) => {
    const closed = await db.$transaction(async (tx) => {
      const rows = await tx.complaint.updateManyAndReturn({
        where: { id: { in: parsedInput.complaintIds }, status: { in: [...WAITING] } },
        data: { status: "SPAM", closedAt: new Date(), closedById: ctx.session.user.id },
        select: { id: true },
      });
      for (const { id } of rows) {
        await writeAudit(tx, {
          actorUserId: ctx.session.user.id,
          actorKind: "ADMIN",
          action: "complaint.closed_as_spam",
          entityType: "Complaint",
          entityId: id,
          changes: [{ field: "status", after: "SPAM" }],
        });
      }
      return rows.length;
    });
    revalidatePath("/admin/complaints");
    return { closed };
  });
