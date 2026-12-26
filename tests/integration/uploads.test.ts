import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Files, through the actions that create them. Only the calls to storage are faked: a unit test
 * with a mocked database cannot see that the database refuses a row, which is how every upload
 * once failed (`media_assets_storage_location`).
 */

const bucket = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://storage.example.test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-only";
  return {
    createSignedUploadUrl: vi.fn(),
    info: vi.fn(),
    remove: vi.fn(),
    upload: vi.fn(),
  };
});
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ storage: { from: () => bucket } }),
}));

import { submitAssignment } from "@/actions/learning";
import {
  attachLessonResources,
  finalizeResourceUpload,
  requestResourceUpload,
} from "@/actions/resources";
import {
  finalizeSubmissionUpload,
  requestMilestoneUpload,
  requestSubmissionUpload,
} from "@/actions/submissions";
import { db } from "@/lib/db";
import { generateReport } from "@/lib/enterprise/reports";

import {
  createCourse,
  createProjectRun,
  createTenant,
  createUser,
  enrol,
} from "./support/fixtures";
import { actAs } from "./support/session";

const PDF = { filename: "My work.pdf", mime: "application/pdf", sizeBytes: 1000 };

beforeEach(() => {
  vi.clearAllMocks();
  bucket.createSignedUploadUrl.mockResolvedValue({
    data: { signedUrl: "https://storage.example.test/put", token: "t" },
    error: null,
  });
  bucket.info.mockResolvedValue({
    data: { size: PDF.sizeBytes, contentType: PDF.mime },
    error: null,
  });
  bucket.remove.mockResolvedValue({ error: null });
  bucket.upload.mockResolvedValue({ error: null });
});

/** A learner enrolled in a course with one assignment that takes files. */
async function assignmentLearner() {
  const { tenant } = await createTenant();
  const { course, lesson } = await createCourse(tenant.id);
  await db.lesson.update({ where: { id: lesson.id }, data: { type: "ASSIGNMENT" } });
  await db.assignment.create({
    data: {
      organizationId: tenant.id,
      lessonId: lesson.id,
      title: "Work",
      instructions: "Do",
      submissionKinds: ["FILE"],
    },
  });
  const learner = await createUser();
  await enrol(learner, course.id);
  actAs(learner);
  return { tenant, learner, target: { courseId: course.id, lessonId: lesson.id } };
}

describe("a learner's submission", () => {
  it("is uploaded, confirmed and handed in", async () => {
    const { tenant, learner, target } = await assignmentLearner();
    const requested = await requestSubmissionUpload({ ...target, ...PDF });
    expect(requested?.serverError).toBeUndefined();
    const assetId = requested!.data!.assetId;
    expect(await db.mediaAsset.findUniqueOrThrow({ where: { id: assetId } })).toMatchObject({
      organizationId: tenant.id,
      uploadedById: learner.id,
      bucket: "submissions",
      path: `${tenant.id}/${assetId}/My-work.pdf`,
      status: "UPLOADING",
    });

    expect((await finalizeSubmissionUpload({ assetId }))?.serverError).toBeUndefined();
    const submitted = await submitAssignment({ ...target, mediaAssetIds: [assetId] });
    expect(submitted?.serverError).toBeUndefined();
    expect(await db.submissionFile.findFirstOrThrow()).toMatchObject({ mediaAssetId: assetId });
  });

  it("leaves no row when storage cannot sign the address", async () => {
    const { target } = await assignmentLearner();
    bucket.createSignedUploadUrl.mockResolvedValue({ data: null, error: { message: "down" } });
    expect((await requestSubmissionUpload({ ...target, ...PDF }))?.serverError).toBeTruthy();
    expect(await db.mediaAsset.count()).toBe(0);
  });

  it("works for a project milestone too", async () => {
    const { tenant } = await createTenant();
    const learner = await createUser();
    await createProjectRun({
      organizationId: tenant.id,
      learnerId: learner.id,
      run: { status: "IN_PROGRESS" },
    });
    const run = await db.projectInstance.findFirstOrThrow();
    actAs(learner);
    const requested = await requestMilestoneUpload({ projectInstanceId: run.id, ...PDF });
    expect(requested?.serverError).toBeUndefined();
    expect(await db.mediaAsset.count({ where: { path: { not: null } } })).toBe(1);
  });
});

describe("a course resource", () => {
  it("is uploaded, confirmed and attached to its lesson", async () => {
    const { tenant, owner } = await createTenant();
    const { course, lesson } = await createCourse(tenant.id);
    await db.lesson.update({ where: { id: lesson.id }, data: { type: "RESOURCE" } });
    actAs(owner);
    const base = { tenantSlug: tenant.slug };
    const requested = await requestResourceUpload({ ...base, courseId: course.id, ...PDF });
    expect(requested?.serverError).toBeUndefined();
    const assetId = requested!.data!.assetId;
    expect((await finalizeResourceUpload({ ...base, assetId }))?.serverError).toBeUndefined();
    const attached = await attachLessonResources({
      ...base,
      courseId: course.id,
      lessonId: lesson.id,
      resources: [{ assetId, title: "Slides" }],
    });
    expect(attached?.serverError).toBeUndefined();
    expect(await db.lessonResource.findFirstOrThrow()).toMatchObject({ mediaAssetId: assetId });
    expect(await db.mediaAsset.findUniqueOrThrow({ where: { id: assetId } })).toMatchObject({
      bucket: "uploads",
      path: `${tenant.id}/${assetId}/My-work.pdf`,
      status: "READY",
    });
  });
});

describe("a report written by the server", () => {
  async function queued() {
    const { tenant, owner } = await createTenant({ type: "ENTERPRISE" });
    return db.reportExport.create({
      data: { organizationId: tenant.id, kind: "COMPLETION", requestedById: owner.id },
    });
  }

  it("is stored as a READY file and linked to the report", async () => {
    const report = await queued();
    const done = await generateReport(report.id);
    expect(done).toMatchObject({ status: "READY", inlineCsv: null });
    const asset = await db.mediaAsset.findUniqueOrThrow({ where: { id: done!.fileAssetId! } });
    expect(asset).toMatchObject({ status: "READY", bucket: "submissions", mime: "text/csv" });
    expect(bucket.upload.mock.calls[0]![0]).toBe(asset.path);
  });

  it("fails with no READY file when storage refuses it", async () => {
    const report = await queued();
    bucket.upload.mockResolvedValue({ error: { message: "down" } });
    await expect(generateReport(report.id)).rejects.toThrow("Storage upload failed");
    expect((await db.reportExport.findUniqueOrThrow({ where: { id: report.id } })).status).toBe(
      "FAILED",
    );
    expect((await db.mediaAsset.findMany()).map((a) => a.status)).toEqual(["FAILED"]);
  });
});
