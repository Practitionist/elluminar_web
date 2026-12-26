"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { loadMentorFeeSnapshot, MentorFeeRateMissingError } from "@/lib/commerce/mentor-fees";
import { db } from "@/lib/db";
import { ActionError, adminActionClient, authActionClient } from "@/lib/safe-action";

export const applyAsMentor = authActionClient
  .inputSchema(
    z.object({
      headline: z.string().min(10).max(160),
      bio: z.string().min(30).max(4000),
      expertiseTags: z.array(z.string().min(1).max(30)).min(1).max(10),
      level: z.enum(["ASSOCIATE", "SENIOR", "PRINCIPAL"]).default("ASSOCIATE"),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const existing = await db.mentorProfile.findUnique({
      where: { userId: ctx.session.user.id },
    });
    if (existing) throw new ActionError("You already have a mentor profile.");

    await db.mentorProfile.create({
      data: {
        userId: ctx.session.user.id,
        headline: parsedInput.headline,
        bio: parsedInput.bio,
        expertiseTags: parsedInput.expertiseTags,
        level: parsedInput.level,
        status: "APPLIED",
      },
    });
    revalidatePath("/mentor");
    return { ok: true };
  });

export const vetMentor = adminActionClient
  .inputSchema(
    z.object({
      mentorProfileId: z.uuid(),
      decision: z.enum(["ACTIVE", "SUSPENDED"]),
      level: z.enum(["ASSOCIATE", "SENIOR", "PRINCIPAL"]).optional(),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const profile = await db.mentorProfile.findUnique({
      where: { id: parsedInput.mentorProfileId },
    });
    if (!profile) throw new ActionError("Mentor not found.");
    const vetted = await db.mentorProfile.updateMany({
      where: { id: profile.id, status: profile.status },
      data: {
        status: parsedInput.decision,
        level: parsedInput.level ?? profile.level,
        vettedById: ctx.session.user.id,
        vettedAt: new Date(),
      },
    });
    if (vetted.count !== 1) throw new ActionError("The mentor changed meanwhile. Reload and retry.");
    await db.notification.create({
      data: {
        userId: profile.userId,
        category: "MENTOR",
        title:
          parsedInput.decision === "ACTIVE"
            ? "You're approved as a mentor 🎉"
            : "Mentor application update",
        body:
          parsedInput.decision === "ACTIVE"
            ? "Your mentor workspace is live — assignments will start flowing."
            : "Your application wasn't approved at this time.",
        actionUrl: "/mentor",
      },
    });
    revalidatePath("/admin/mentors");
    return { ok: true };
  });

/**
 * Admin assigns a mentor and schedules kickoff — setting mentorKickoffAt,
 * which is the project refund cutoff.
 */
export const assignMentorToInstance = adminActionClient
  .inputSchema(
    z.object({
      projectInstanceId: z.uuid(),
      mentorProfileId: z.uuid(),
      kickoffAt: z.coerce.date(),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const [instance, mentor] = await Promise.all([
      db.projectInstance.findUnique({
        where: { id: parsedInput.projectInstanceId },
        include: { project: true },
      }),
      db.mentorProfile.findUnique({
        where: { id: parsedInput.mentorProfileId },
        include: {
          assignments: { where: { unassignedAt: null } },
        },
      }),
    ]);
    if (!instance || instance.status !== "PENDING_KICKOFF") {
      throw new ActionError("Instance not found or already kicked off.");
    }
    if (!mentor || mentor.status !== "ACTIVE") {
      throw new ActionError("Mentor not available.");
    }
    if (mentor.assignments.length >= mentor.maxActiveInstances) {
      throw new ActionError("Mentor is at capacity.");
    }
    if (parsedInput.kickoffAt < new Date()) {
      throw new ActionError("Kickoff must be in the future.");
    }

    await db.$transaction(async (tx) => {
      const kicked = await tx.projectInstance.updateMany({
        where: { id: instance.id, status: "PENDING_KICKOFF" },
        data: {
          status: "IN_PROGRESS",
          mentorKickoffAt: parsedInput.kickoffAt,
          startedAt: new Date(),
          dueAt: new Date(
            parsedInput.kickoffAt.getTime() +
              instance.project.durationWeeksMax * 7 * 86400_000,
          ),
        },
      });
      if (kicked.count !== 1) throw new ActionError("Instance not found or already kicked off.");
      // Read after the swap (which holds the instance row lock refund approval also takes): a
      // refund that is open or being processed must settle before the mentor starts work.
      if (instance.orderItemId) {
        const openRefund = await tx.refund.findFirst({
          where: {
            orderItemId: instance.orderItemId,
            status: { in: ["REQUESTED", "APPROVED", "PROCESSING"] },
          },
          select: { id: true },
        });
        if (openRefund) {
          throw new ActionError(
            "The learner has a refund open for this project. It must be decided before kickoff.",
          );
        }
      }
      // The fees agreed for this run are fixed now; a later rate change applies to later assignments.
      const fees = await loadMentorFeeSnapshot(tx, instance.project.tier).catch((err) => {
        if (err instanceof MentorFeeRateMissingError) {
          throw new ActionError(`${err.message}. Set it before assigning a mentor.`);
        }
        throw err;
      });
      await tx.mentorAssignment.create({
        data: {
          projectInstanceId: instance.id,
          mentorProfileId: mentor.id,
          role: "PRIMARY",
          ...fees,
          assignedById: ctx.session.user.id,
        },
      });
      await tx.notification.createMany({
        data: [
          {
            userId: instance.userId,
            category: "PROJECT",
            title: "Your mentor is assigned 🚀",
            body: `Kickoff for “${instance.project.title}” is ${parsedInput.kickoffAt.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}. Refunds close at kickoff.`,
            actionUrl: `/learn/projects/${instance.id}`,
          },
          {
            userId: mentor.userId,
            category: "MENTOR",
            title: "New project assignment",
            body: `You're the primary mentor for “${instance.project.title}”.`,
            actionUrl: `/mentor/instances/${instance.id}`,
          },
        ],
      });
    });

    revalidatePath("/admin/projects");
    return { ok: true };
  });
