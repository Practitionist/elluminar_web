import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * What an instructor adds to a course and a project, a lesson anyone can open, and leaving a free course. Only the
 * calls to storage are faked.
 */

const bucket = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://storage.example.test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-only";
  return { createSignedUploadUrl: vi.fn(), createSignedUrl: vi.fn(), info: vi.fn(), remove: vi.fn() };
});
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ storage: { from: () => bucket } }),
}));

import { createCheckout } from "@/actions/checkout";
import { updateCourseSettings } from "@/actions/course";
import { leaveCourse } from "@/actions/learning";
import { removePicture, requestPictureUpload, savePicture } from "@/actions/pictures";
import CoursePage, { generateMetadata } from "@/app/(marketing)/courses/[tenantSlug]/[courseSlug]/page";
import PreviewLessonPage from "@/app/(marketing)/courses/[tenantSlug]/[courseSlug]/lessons/[lessonId]/page";
import { getCourseCatalog, getProjectCatalog } from "@/lib/catalog";
import { resolveCourseAccess } from "@/lib/commerce/entitlements";
import { db } from "@/lib/db";

import { renderPage, textOf } from "../support/render";
import { createCourse, createProjectRun, createTenant, createUser, enrol, type TestUser } from "./support/fixtures";
import { actAs } from "./support/session";

const FILE = { filename: "Queue.png", mime: "image/png" as const, sizeBytes: 1000 };

beforeEach(() => {
  vi.clearAllMocks();
  bucket.createSignedUploadUrl.mockResolvedValue({
    data: { signedUrl: "https://storage.example.test/put", token: "t" },
    error: null,
  });
  bucket.createSignedUrl.mockResolvedValue({
    data: { signedUrl: "https://storage.example.test/signed" },
    error: null,
  });
  bucket.info.mockResolvedValue({ data: { size: FILE.sizeBytes, contentType: FILE.mime }, error: null });
  bucket.remove.mockResolvedValue({ error: null });
});

async function studio(opts: Parameters<typeof createCourse>[1] = {}) {
  const { tenant, owner } = await createTenant();
  const made = await createCourse(tenant.id, opts);
  const item = { tenantSlug: tenant.slug, itemType: "COURSE" as const, itemId: made.course.id };
  actAs(owner);
  return { tenant, owner, item, ...made };
}
type Studio = Awaited<ReturnType<typeof studio>>;
type Item = { tenantSlug: string; itemType: "COURSE" | "PROJECT"; itemId: string };

async function upload(item: Item) {
  const result = await requestPictureUpload({ ...item, ...FILE });
  expect(result?.serverError).toBeUndefined();
  return result!.data!.assetId;
}
async function addPicture(item: Item, alt = "Three servers") {
  const assetId = await upload(item);
  expect((await savePicture({ ...item, assetId, alt }))?.data).toEqual({ ok: true });
  return assetId;
}
const changes = () => db.contentChange.findMany({ where: { seenAt: null }, select: { kinds: true } });
const params = (s: Studio) => ({ tenantSlug: s.tenant.slug, courseSlug: s.course.slug });
const coursePage = (s: Studio, viewer: TestUser | null = null) => {
  actAs(viewer);
  return renderPage(CoursePage({ params: Promise.resolve(params(s)) }));
};

describe("the picture of a course and a project", () => {
  it("is on the page and in the catalogue at once, with its words, and on the staff list", async () => {
    const s = await studio();
    const assetId = await addPicture(s.item);
    const { path } = await db.mediaAsset.findUniqueOrThrow({ where: { id: assetId } });
    const url = `https://storage.example.test/storage/v1/object/public/public-assets/${path}`;

    const page = await coursePage(s);
    expect(page).toContain(`src="${url}"`);
    expect(page).toContain('alt="Three servers"');
    expect((await getCourseCatalog({}))[0]!.card.picture).toEqual({ url, alt: "Three servers" });
    expect(await changes()).toEqual([{ kinds: ["PICTURE"] }]);

    const { project } = await createProjectRun({
      organizationId: s.tenant.id,
      learnerId: (await createUser()).id,
    });
    actAs(s.owner);
    await addPicture({ ...s.item, itemType: "PROJECT", itemId: project.id }, "A diagram");
    const listed = await getProjectCatalog({});
    expect(listed.find((p) => p.card.picture)?.card.picture?.alt).toBe("A diagram");
  });

  it("deletes the old file when it is replaced or removed, and keeps it when only the words change", async () => {
    const s = await studio();
    const first = await addPicture(s.item);
    const { path } = await db.mediaAsset.findUniqueOrThrow({ where: { id: first } });
    expect((await savePicture({ ...s.item, alt: "Four servers" }))?.data).toEqual({ ok: true });
    expect(bucket.remove).not.toHaveBeenCalled();

    const second = await addPicture(s.item, "Five servers");
    expect(bucket.remove).toHaveBeenCalledWith([path]);
    expect((await db.mediaAsset.findMany()).map((a) => a.id)).toEqual([second]);

    expect((await removePicture(s.item))?.data).toEqual({ ok: true });
    expect(await db.mediaAsset.count()).toBe(0);
    expect(await coursePage(s)).not.toContain("<img");
  });

  it("gives no upload address to a studio that waits for approval", async () => {
    const s = await studio();
    await db.organization.update({ where: { id: s.tenant.id }, data: { status: "APPLIED", sellStatus: "PENDING" } });
    expect((await requestPictureUpload({ ...s.item, ...FILE }))?.serverError).toBeDefined();
    expect(bucket.createSignedUploadUrl).not.toHaveBeenCalled();
    expect(await db.mediaAsset.count()).toBe(0);
  });

  it("refuses other files, other people and other studios, and leaves nothing behind", async () => {
    const s = await studio();
    for (const file of [
      { ...FILE, mime: "image/svg+xml" },
      { ...FILE, sizeBytes: 3 * 1024 * 1024 },
    ]) {
      const refused = await requestPictureUpload({ ...s.item, ...file } as never);
      expect(refused?.validationErrors).toBeDefined();
    }
    const kept = await addPicture(s.item);
    expect((await savePicture({ ...s.item, alt: "  " }))?.validationErrors).toBeDefined();

    // What arrived is not what was announced.
    const wrong = await upload(s.item);
    bucket.info.mockResolvedValueOnce({ data: { size: 5, contentType: "text/html" }, error: null });
    expect((await savePicture({ ...s.item, assetId: wrong, alt: "x" }))?.serverError).toBeDefined();

    const rival = await studio();
    expect((await requestPictureUpload({ ...rival.item, itemId: s.course.id, ...FILE }))?.serverError).toBeDefined();
    const theirs = await upload(rival.item);
    const stolen = await savePicture({ ...rival.item, itemId: s.course.id, assetId: theirs, alt: "x" });
    expect(stolen?.serverError).toBeDefined();
    expect((await removePicture({ ...rival.item, itemId: s.course.id }))?.serverError).toBeDefined();
    expect(await db.mediaAsset.count({ where: { id: theirs } })).toBe(0);

    // Someone else's upload, also one of the same studio.
    actAs(s.owner);
    const mine = await upload(s.item);
    const colleague = await createUser();
    await db.membership.create({
      data: { organizationId: s.tenant.id, userId: colleague.id, role: "ORG_INSTRUCTOR" },
    });
    actAs(colleague);
    expect((await savePicture({ ...s.item, assetId: mine, alt: "x" }))?.serverError).toBeDefined();
    actAs(await createUser());
    expect((await removePicture(s.item))?.serverError).toBeDefined();

    const now = await db.product.findUniqueOrThrow({ where: { id: s.course.id } });
    expect(now.thumbnailAssetId).toBe(kept);
  });
});

describe("the description of a course", () => {
  it("is formatted on the page and plain in a shared link, does no harm, and is on the staff list", async () => {
    const s = await studio();
    const save = (description: string | undefined) =>
      updateCourseSettings({
        tenantSlug: s.tenant.slug,
        courseId: s.course.id,
        title: s.course.title,
        description,
        level: "BEGINNER",
        visibility: "MARKETPLACE",
        selfPacedEnabled: true,
        liveEnabled: false,
        certificateEnabled: true,
      });
    const text = "# Queues\n\nLearn **fast**.\n\n<img src=x onerror=alert(1)>";
    expect((await save(text))?.data).toEqual({ ok: true });
    const page = await coursePage(s);
    expect(page).toMatch(/<h2[^>]*>Queues<\/h2>/);
    expect(page).toMatch(/<strong[^>]*>fast<\/strong>/);
    expect(page).not.toContain("<img");
    const metadata = await generateMetadata({ params: Promise.resolve(params(s)) });
    expect(metadata.description).toContain("Queues Learn fast.");
    expect(await changes()).toEqual([{ kinds: ["PAGE_TEXT"] }]);

    const stored = async () => (await db.course.findUniqueOrThrow({ where: { id: s.course.id } })).description;
    actAs(s.owner);
    await save(undefined);
    expect(await stored()).toBe(text);
    await save("");
    expect(await stored()).toBeNull();
  });
});

describe("a free preview lesson", () => {
  const open = (s: Studio, viewer: TestUser | null, lessonId = s.lesson.id) => {
    actAs(viewer);
    return PreviewLessonPage({ params: Promise.resolve({ ...params(s), lessonId }) }).then(renderPage);
  };
  const set = (s: Studio, data: Parameters<typeof db.lesson.update>[0]["data"]) =>
    db.lesson.update({ where: { id: s.lesson.id }, data });

  it("opens for a visitor from the course page, and shows nothing else of the course", async () => {
    const s = await studio();
    await set(s, { isFreePreview: true, body: "# Open\nto all" });
    const other = await db.lesson.create({
      data: {
        organizationId: s.tenant.id,
        courseId: s.course.id,
        sectionId: s.section.id,
        type: "ARTICLE",
        title: "Paid lesson",
        body: "for buyers only",
        position: 1,
      },
    });
    const page = await coursePage(s);
    expect(page).toContain(`/courses/${s.tenant.slug}/${s.course.slug}/lessons/${s.lesson.id}`);
    expect(page).not.toContain(`/lessons/${other.id}`);
    expect(page).not.toContain("for buyers only");

    const lesson = await open(s, null);
    expect(textOf(lesson)).toContain("Open to all");
    expect(lesson).not.toContain("Paid lesson");
    await expect(open(s, null, other.id)).rejects.toThrow("NOT_FOUND");
    // Under the name of another course it isn't there either.
    const elsewhere = await studio();
    await expect(open(elsewhere, null, s.lesson.id)).rejects.toThrow("NOT_FOUND");
  });

  it("closes when it is archived, when it is no preview, and for a type that needs an account", async () => {
    const s = await studio();
    await expect(open(s, null)).rejects.toThrow("NOT_FOUND");
    await set(s, { isFreePreview: true, archivedAt: new Date() });
    await expect(open(s, null)).rejects.toThrow("NOT_FOUND");
    await set(s, { archivedAt: null, type: "QUIZ" });
    await expect(open(s, null)).rejects.toThrow("NOT_FOUND");
    expect(await coursePage(s)).not.toContain("/lessons/");
  });

  it("of a course that is not on sale opens for its studio, and of a private one for nobody", async () => {
    const draft = await studio({ status: "DRAFT" });
    await set(draft, { isFreePreview: true, body: "Soon" });
    expect(textOf(await open(draft, draft.owner))).toContain("Soon");
    await expect(open(draft, null)).rejects.toThrow("NOT_FOUND");
    await expect(open(draft, await createUser())).rejects.toThrow("NOT_FOUND");

    const hidden = await studio({ visibility: "PRIVATE" });
    await set(hidden, { isFreePreview: true });
    await expect(open(hidden, null)).rejects.toThrow("NOT_FOUND");
  });

  it("gives a visitor the files of that lesson", async () => {
    const s = await studio();
    await set(s, { isFreePreview: true, type: "RESOURCE" });
    const file = await db.mediaAsset.create({
      data: {
        organizationId: s.tenant.id,
        bucket: "uploads",
        path: "x/y.pdf",
        filename: "y.pdf",
        mime: "application/pdf",
        status: "READY",
      },
    });
    await db.lessonResource.create({
      data: { organizationId: s.tenant.id, lessonId: s.lesson.id, mediaAssetId: file.id, title: "Notes" },
    });
    expect(await open(s, null)).toContain("https://storage.example.test/signed");
  });
});

describe("leaving a course", () => {
  const joinFree = async (s: Studio, student: TestUser) => {
    actAs(student);
    const joined = await createCheckout({ freeItem: { courseId: s.course.id } });
    expect(joined?.data?.status).toBe("enrolled");
    return db.enrollment.findFirstOrThrow({ where: { userId: student.id, courseId: s.course.id } });
  };
  const access = async (student: TestUser, s: Studio) =>
    (await resolveCourseAccess(student.id, s.course.id)).access;

  it("ends free access, keeps the progress, and joining again goes on from there", async () => {
    const s = await studio({ priceMinor: 0n });
    const student = await createUser();
    const enrollment = await joinFree(s, student);
    await db.lessonProgress.create({
      data: { enrollmentId: enrollment.id, lessonId: s.lesson.id, status: "COMPLETED", completedAt: new Date() },
    });
    await db.enrollment.update({ where: { id: enrollment.id }, data: { progressBps: 5000 } });

    expect((await leaveCourse({ enrollmentId: enrollment.id }))?.data).toEqual({ ok: true });
    expect(await access(student, s)).toBe(false);
    expect((await leaveCourse({ enrollmentId: enrollment.id }))?.serverError).toBeDefined();

    const again = await joinFree(s, student);
    expect(again).toMatchObject({ id: enrollment.id, progressBps: 5000 });
    expect(await access(student, s)).toBe(true);
    expect(await db.lessonProgress.count({ where: { enrollmentId: enrollment.id } })).toBe(1);
    const grants = await db.enrollmentGrant.findMany({ orderBy: { createdAt: "asc" } });
    expect(grants.map((g) => g.revokeReason)).toEqual(["LEFT", null]);
  });

  it("is for the student alone", async () => {
    const s = await studio({ priceMinor: 0n });
    const student = await createUser();
    const enrollment = await joinFree(s, student);
    actAs(await createUser());
    expect((await leaveCourse({ enrollmentId: enrollment.id }))?.serverError).toBeDefined();
    actAs(null);
    expect((await leaveCourse({ enrollmentId: enrollment.id }))?.serverError).toBeDefined();
    expect(await access(student, s)).toBe(true);
  });

  it("never ends access that was paid for or given, also beside a free one", async () => {
    const s = await studio();
    const student = await createUser();
    const enrollment = await enrol(student, s.course.id, {
      grant: { source: "ADMIN_GRANT", grantedById: s.owner.id },
    });
    actAs(student);
    expect((await leaveCourse({ enrollmentId: enrollment.id }))?.serverError).toBeDefined();
    await db.enrollmentGrant.create({ data: { enrollmentId: enrollment.id, source: "FREE" } });
    expect((await leaveCourse({ enrollmentId: enrollment.id }))?.data).toEqual({ ok: true });
    expect(await access(student, s)).toBe(true);
  });

  it("never ends a course that a coupon made free", async () => {
    const s = await studio();
    const student = await createUser();
    const order = await db.order.create({
      data: {
        userId: student.id,
        status: "PAID",
        paidAt: new Date(),
        billingName: student.name,
        billingEmail: student.email,
        subtotalMinor: 500n,
        discountMinor: 500n,
        taxMinor: 0n,
        totalMinor: 0n,
        items: {
          create: {
            productId: s.course.id,
            productType: "COURSE",
            sellerOrganizationId: s.tenant.id,
            title: s.course.title,
            unitAmountMinor: 500n,
            discountMinor: 500n,
            totalMinor: 0n,
            refundRuleVersion: 1,
          },
        },
      },
      include: { items: true },
    });
    const enrollment = await db.enrollment.create({
      data: {
        userId: student.id,
        courseId: s.course.id,
        sellerOrganizationId: s.tenant.id,
        grants: { create: { source: "PURCHASE", orderItemId: order.items[0]!.id } },
      },
    });
    actAs(student);
    expect((await leaveCourse({ enrollmentId: enrollment.id }))?.serverError).toBeDefined();
    expect(await access(student, s)).toBe(true);
  });
});
