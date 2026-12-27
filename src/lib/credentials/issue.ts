import "server-only";

import { customAlphabet } from "nanoid";

import { db } from "@/lib/db";
import { Prisma, type Credential } from "@/generated/prisma/client";
import { REFUND_REVOKE_REASON } from "@/lib/credentials/revoke";
import { liveGrantWhere } from "@/lib/learning/enrollment";

/**
 * Issues verifiable credentials. The holder's name, the title and the issuer are copied at issue and
 * are what public pages print, so renaming a person, a course or an organization later never changes
 * a certificate already out in the world.
 */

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
 * Creates the credential of one source, or returns the unrevoked one it already has: the partial
 * unique picks one inserter when two race. A source whose credential was revoked gets no new one by
 * itself; `reissue` says someone decided it should. `created` is true only for the inserting caller.
 */
async function createOnce(
  source: Prisma.CredentialWhereInput,
  data: Omit<Prisma.CredentialUncheckedCreateInput, "verificationCode">,
  opts: { reissue: boolean },
): Promise<{ credential: Credential; created: boolean } | null> {
  const existing = await db.credential.findFirst({
    where: source,
    orderBy: { revokedAt: { sort: "desc", nulls: "first" } },
  });
  if (existing && !existing.revokedAt) return { credential: existing, created: false };
  if (existing && !opts.reissue) return null;
  try {
    const credential = await db.credential.create({
      data: { ...data, verificationCode: formatVerificationCode() },
    });
    return { credential, created: true };
  } catch (err) {
    if (isUniqueViolation(err)) {
      const winner = await db.credential.findFirst({ where: { ...source, revokedAt: null } });
      if (winner) return { credential: winner, created: false };
    }
    throw err;
  }
}

/**
 * Issues a course-completion credential once per learner and course. The learner must have finished
 * it and still have access: work graded after a refund completes nothing.
 */
export async function issueCourseCredentialIfEarned(
  enrollmentId: string,
  opts: { reissue: boolean } = { reissue: false },
) {
  const enrollment = await db.enrollment.findUniqueOrThrow({
    where: { id: enrollmentId },
    include: {
      course: { include: { product: true, organization: { select: { displayName: true } } } },
      user: { select: { name: true } },
      grants: { where: liveGrantWhere(), select: { id: true }, take: 1 },
    },
  });
  if (!enrollment.course.certificateEnabled) return null;
  if (!enrollment.completedAt || enrollment.grants.length === 0) return null;

  const template =
    (enrollment.course.certificateTemplateId
      ? await db.certificateTemplate.findUnique({
          where: { id: enrollment.course.certificateTemplateId },
        })
      : null) ??
    (await db.certificateTemplate.findFirst({
      where: { organizationId: null, kind: "GENERIC", active: true },
    }));

  const issued = await createOnce(
    { userId: enrollment.userId, kind: "COURSE", courseId: enrollment.courseId },
    {
      userId: enrollment.userId,
      kind: "COURSE",
      courseId: enrollment.courseId,
      enrollmentId: enrollment.id,
      templateId: template?.id,
      holderName: enrollment.user.name,
      title: enrollment.course.product.title,
      issuerName: enrollment.course.organization.displayName,
      coBrandPartnerName: template?.coBrandPartnerName,
    },
    opts,
  );
  if (!issued?.created) return issued?.credential ?? null;
  const { credential } = issued;

  await db.notification.create({
    data: {
      userId: enrollment.userId,
      category: "CREDENTIAL",
      title: "Certificate earned 🎉",
      body: `You completed “${enrollment.course.product.title}”. Your verifiable certificate is ready.`,
      actionUrl: `/verify/${credential.verificationCode}`,
    },
  });
  return credential;
}

/**
 * A learner who finished a course, was refunded and has access again gets a new certificate. One
 * revoked for any other reason stays revoked: only a person can decide to replace that.
 */
export async function reissueCourseCredentialAfterRepurchase(enrollmentId: string) {
  const enrollment = await db.enrollment.findUnique({
    where: { id: enrollmentId },
    select: { userId: true, courseId: true, completedAt: true },
  });
  if (!enrollment?.completedAt) return null;
  const history = await db.credential.findMany({
    where: { userId: enrollment.userId, courseId: enrollment.courseId, kind: "COURSE" },
    select: { revokedAt: true, revokeReason: true },
  });
  const refundedOnly =
    history.length > 0 &&
    history.every((c) => c.revokedAt !== null && c.revokeReason === REFUND_REVOKE_REASON);
  return refundedOnly ? issueCourseCredentialIfEarned(enrollmentId, { reissue: true }) : null;
}

/** Issues a co-branded program credential on completion (idempotent). */
export async function issueProgramCredential(
  programEnrollmentId: string,
  opts: { reissue: boolean } = { reissue: false },
) {
  const pe = await db.programEnrollment.findUniqueOrThrow({
    where: { id: programEnrollmentId },
    include: {
      user: { select: { name: true } },
      programGroup: {
        include: {
          program: {
            include: {
              certificateTemplate: true,
              organization: { select: { displayName: true } },
            },
          },
        },
      },
    },
  });

  const program = pe.programGroup.program;
  const partnerName = program.certificateTemplate?.coBrandPartnerName ?? null;

  const issued = await createOnce(
    { kind: "PROGRAM", programEnrollmentId },
    {
      userId: pe.userId,
      kind: "PROGRAM",
      programEnrollmentId,
      templateId: program.certificateTemplateId,
      holderName: pe.user.name,
      title: program.title,
      issuerName: program.organization.displayName,
      grade: pe.finalGrade,
      coBrandPartnerName: partnerName,
    },
    opts,
  );
  if (!issued?.created) return issued?.credential ?? null;
  const { credential } = issued;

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

/**
 * Issues the credential of a passed project (idempotent). Every pass gets one, so
 * `Project.certificateEnabled` is not asked, and a run that has not passed gets none.
 */
export async function issueProjectCredential(
  projectRunId: string,
  opts: { reissue: boolean } = { reissue: false },
) {
  const run = await db.projectRun.findUniqueOrThrow({
    where: { id: projectRunId },
    include: {
      user: { select: { name: true } },
      project: { include: { product: true, organization: { select: { displayName: true } } } },
    },
  });
  if (run.status !== "PASSED") return null;

  const issued = await createOnce(
    { kind: "PROJECT", projectRunId },
    {
      userId: run.userId,
      kind: "PROJECT",
      projectRunId,
      templateId: run.project.certificateTemplateId,
      holderName: run.user.name,
      title: run.project.product.title,
      issuerName: run.project.organization.displayName,
      grade:
        run.finalScoreBps != null ? `${Math.round(run.finalScoreBps / 100)}%` : null,
    },
    opts,
  );
  if (!issued?.created) return issued?.credential ?? null;
  const { credential } = issued;

  await db.notification.create({
    data: {
      userId: run.userId,
      category: "CREDENTIAL",
      title: "Project credential earned 🏆",
      body: `Mentor-verified: “${run.project.product.title}”. Share your proof of work.`,
      actionUrl: `/verify/${credential.verificationCode}`,
    },
  });
  return credential;
}
