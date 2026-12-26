import "server-only";

import { customAlphabet } from "nanoid";

import { db } from "@/lib/db";
import { Prisma, type Credential } from "@/generated/prisma/client";

// Unambiguous, human-readable verification codes (no 0/O/1/I).
const codeAlphabet = customAlphabet("23456789ABCDEFGHJKMNPQRSTUVWXYZ", 12);

function formatVerificationCode() {
  const raw = codeAlphabet();
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

function isUniqueViolation(err: unknown) {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

/**
 * Creates the credential, or returns the existing one when the per-source partial
 * unique rejects a concurrent insert. `created` is true only for the inserting caller.
 */
async function createOnce(
  data: Prisma.CredentialUncheckedCreateInput,
  find: () => Promise<Credential | null>,
): Promise<{ credential: Credential; created: boolean }> {
  try {
    return { credential: await db.credential.create({ data }), created: true };
  } catch (err) {
    if (isUniqueViolation(err)) {
      const existing = await find();
      if (existing) return { credential: existing, created: false };
    }
    throw err;
  }
}

/** Issues a course-completion credential once (idempotent per learner and course). */
export async function issueCourseCredentialIfEarned(enrollmentId: string) {
  const enrollment = await db.enrollment.findUniqueOrThrow({
    where: { id: enrollmentId },
    include: { course: true, user: true },
  });
  if (!enrollment.course.certificateEnabled) return null;

  const template =
    (enrollment.course.certificateTemplateId
      ? await db.certificateTemplate.findUnique({
          where: { id: enrollment.course.certificateTemplateId },
        })
      : null) ??
    (await db.certificateTemplate.findFirst({
      where: { organizationId: null, kind: "GENERIC", active: true },
    }));

  const { credential, created } = await createOnce(
    {
      userId: enrollment.userId,
      kind: "COURSE",
      courseId: enrollment.courseId,
      enrollmentId: enrollment.id,
      templateId: template?.id,
      title: enrollment.course.title,
      verificationCode: formatVerificationCode(),
      coBrandPartnerName: template?.coBrandPartnerName,
    },
    () =>
      db.credential.findFirst({
        where: { userId: enrollment.userId, kind: "COURSE", courseId: enrollment.courseId },
      }),
  );
  if (!created) return credential;

  await db.notification.create({
    data: {
      userId: enrollment.userId,
      category: "CREDENTIAL",
      title: "Certificate earned 🎉",
      body: `You completed “${enrollment.course.title}”. Your verifiable certificate is ready.`,
      actionUrl: `/verify/${credential.verificationCode}`,
    },
  });
  return credential;
}

/** Issues a co-branded program credential on completion (idempotent). */
export async function issueProgramCredential(programEnrollmentId: string) {
  const pe = await db.programEnrollment.findUniqueOrThrow({
    where: { id: programEnrollmentId },
    include: {
      programCohort: {
        include: { program: { include: { certificateTemplate: true } } },
      },
    },
  });

  const program = pe.programCohort.program;
  const partnerName = program.certificateTemplate?.coBrandPartnerName ?? null;

  // Concurrent rollups (course + project completing together) race here; the partial
  // unique on (programEnrollmentId) WHERE kind='PROGRAM' picks one inserter.
  const { credential, created } = await createOnce(
    {
      userId: pe.userId,
      kind: "PROGRAM",
      programEnrollmentId,
      templateId: program.certificateTemplateId,
      title: program.title,
      grade: pe.finalGrade,
      verificationCode: formatVerificationCode(),
      coBrandPartnerName: partnerName,
    },
    () => db.credential.findFirst({ where: { kind: "PROGRAM", programEnrollmentId } }),
  );
  if (!created) return credential;

  await db.notification.create({
    data: {
      userId: pe.userId,
      category: "CREDENTIAL",
      title: "Program certificate earned 🎓",
      body: `You completed “${program.title}”${partnerName ? ` — co-certified with ${partnerName}` : ""}.`,
      actionUrl: `/verify/${credential.verificationCode}`,
    },
  });
  return credential;
}

/** Issues a project credential when an instance passes (idempotent). */
export async function issueProjectCredential(projectInstanceId: string) {
  const instance = await db.projectInstance.findUniqueOrThrow({
    where: { id: projectInstanceId },
    include: { project: true },
  });
  if (!instance.project.certificateEnabled) return null;

  const { credential, created } = await createOnce(
    {
      userId: instance.userId,
      kind: "PROJECT",
      projectInstanceId,
      templateId: instance.project.certificateTemplateId,
      title: instance.project.title,
      grade:
        instance.finalScoreBps != null ? `${Math.round(instance.finalScoreBps / 100)}%` : null,
      verificationCode: formatVerificationCode(),
    },
    () => db.credential.findFirst({ where: { kind: "PROJECT", projectInstanceId } }),
  );
  if (!created) return credential;

  await db.notification.create({
    data: {
      userId: instance.userId,
      category: "CREDENTIAL",
      title: "Project credential earned 🏆",
      body: `Mentor-verified: “${instance.project.title}”. Share your proof of work.`,
      actionUrl: `/verify/${credential.verificationCode}`,
    },
  });
  return credential;
}
