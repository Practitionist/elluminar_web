import { revalidateTag } from "next/cache";
import { describe, expect, it, vi } from "vitest";

import { addToCart } from "@/actions/cart";
import { confirmCheckout, createCheckout } from "@/actions/checkout";
import {
  deleteEntity,
  reorderEntity,
  reviewCourse,
  setCourseInstructors,
  submitCourseForReview,
  updateCourseSettings,
  upsertLesson,
} from "@/actions/course";
import { markChangeSeen, removeDiscussion, takeOffline } from "@/actions/moderation";
import { acceptAnswer, replyToThread } from "@/actions/discussions";
import { upsertProgram } from "@/actions/program";
import { updateProjectBasics } from "@/actions/projects";
import { updateTenantSettings } from "@/actions/tenant";
import type { Prisma } from "@/generated/prisma/client";
import ModerationPage from "@/app/(admin)/admin/moderation/page";
import CourseForStaffPage from "@/app/(admin)/admin/moderation/courses/[courseId]/page";
import ThreadPage from "@/app/(learn)/learn/courses/[courseId]/discussions/[threadId]/page";
import CoursePage from "@/app/(marketing)/courses/[tenantSlug]/[courseSlug]/page";
import CourseEditorPage from "@/app/(studio)/studio/[tenantSlug]/courses/[courseId]/page";
import { getCourseCatalog, getProjectCatalog } from "@/lib/catalog";
import { resolveCourseAccess } from "@/lib/commerce/entitlements";
import { db } from "@/lib/db";
import { parseRevision } from "@/lib/validation/moderation";

import { renderPage, textOf } from "../support/render";
import { deliverWebhook, startCheckout } from "./support/checkout";
import { fakeProvider } from "./support/fake-provider";
import {
  createCourse,
  createProjectRun,
  createTenant,
  createUser,
  enrol,
  setCartToCourses,
  type TestUser,
} from "./support/fixtures";
import { someoneWaits } from "./support/overlap";
import { actAs, runAs } from "./support/session";

/**
 * Staff take things off sale, see what changed online without them, and read a course before they approve it; a studio
 * sees its page before it is on sale.
 */

const REASON = "Lesson 2 is copied from a book.";

async function studio(status: "DRAFT" | "PUBLISHED" = "PUBLISHED") {
  const { tenant, owner } = await createTenant();
  const made = await createCourse(tenant.id, { status });
  const { course, section, lesson } = made;
  const admin = await createUser({ role: "admin" });
  const ids = { tenantSlug: tenant.slug, courseId: course.id };
  const down = (as: TestUser = admin) => {
    actAs(as);
    return takeOffline({ itemType: "COURSE", itemId: course.id, reason: REASON });
  };
  const page = (viewer: TestUser | null) => {
    actAs(viewer);
    return renderPage(
      CoursePage({ params: Promise.resolve({ tenantSlug: tenant.slug, courseSlug: course.slug }) }),
    );
  };
  const now = () => db.product.findUniqueOrThrow({ where: { id: course.id } });
  /** What staff have in front of them on the course's page. */
  const seen = async () => ({
    updatedAt: (await now()).updatedAt,
    changedAt:
      (await db.contentChange.findFirst({ where: { courseId: course.id, seenAt: null } }))
        ?.lastChangedAt ?? null,
  });
  const write = (body: string, by: TestUser = owner) =>
    runAs(by, () =>
      upsertLesson({
        ...ids,
        sectionId: section.id,
        lessonId: lesson.id,
        type: "ARTICLE",
        title: lesson.title,
        body,
        isFreePreview: false,
      }),
    );
  const open = () => db.contentChange.findMany({ where: { seenAt: null } });
  return { tenant, owner, admin, course, section, lesson, ids, down, page, now, seen, write, open };
}

const join = async (organizationId: string, role: "ORG_INSTRUCTOR" | "ORG_STUDENT") => {
  const user = await createUser();
  await db.membership.create({ data: { organizationId, userId: user.id, role } });
  return user;
};

describe("taking a course off sale", () => {
  it("removes it from the catalogue at once, says why to the studio, and leaves it with who has it", async () => {
    const s = await studio();
    const student = await createUser();
    await enrol(student, s.course.id);
    expect(await getCourseCatalog({})).toHaveLength(1);

    vi.mocked(revalidateTag).mockClear();
    expect((await s.down())?.serverError).toBeUndefined();
    expect(vi.mocked(revalidateTag).mock.calls.map(([tag]) => tag)).toContain("catalog");
    expect(await getCourseCatalog({})).toEqual([]);
    await expect(s.page(null)).rejects.toThrow("NOT_FOUND");
    expect((await resolveCourseAccess(student.id, s.course.id)).access).toBe(true);
    actAs(await createUser());
    const added = await addToCart({ itemType: "COURSE", courseId: s.course.id });
    expect(added?.serverError).toBe("That course isn't available.");

    const [notice, ...more] = await db.notification.findMany({ where: { userId: s.owner.id } });
    expect(more).toEqual([]);
    expect(notice).toMatchObject({ category: "CONTENT", title: `${s.course.title} was taken off sale` });
    expect(notice!.body).toContain(REASON);
    actAs(s.owner);
    const editor = textOf(await renderPage(CourseEditorPage({ params: Promise.resolve(s.ids) })));
    expect(editor).toContain("Our team took this off sale");
    expect(editor).toContain(REASON);

    // The log is permanent, so it says what happened and not the words that were typed.
    const log = await db.auditLog.findFirstOrThrow({
      where: { action: "course.taken_down" },
      include: { changes: true },
    });
    expect(log).toMatchObject({ actorId: s.admin.id, actorKind: "ADMIN", entityId: s.course.id });
    expect(JSON.stringify(log.changes)).not.toContain("copied");

    expect((await s.down())?.serverError).toContain("not on sale any more");
    expect(await db.contentDecision.count()).toBe(1);
  });

  it("needs staff and a reason", async () => {
    const s = await studio();
    for (const person of [s.owner, await createUser()]) {
      expect((await s.down(person))?.serverError).toBe("Admin access required.");
    }
    actAs(s.admin);
    const blank = await takeOffline({ itemType: "COURSE", itemId: s.course.id, reason: "            " });
    expect(blank?.validationErrors).toBeDefined();
    expect((await s.now()).status).toBe("PUBLISHED");
  });

  it("comes back only through a new approval", async () => {
    const s = await studio();
    await s.down();
    actAs(s.admin);
    const skipped = await reviewCourse({
      courseId: s.course.id,
      decision: "PUBLISHED",
      seen: await s.seen(),
    });
    expect(skipped?.serverError).toContain("not waiting any more");
    actAs(s.owner);
    expect((await submitCourseForReview(s.ids))?.serverError).toBeUndefined();
    actAs(s.admin);
    const approved = await reviewCourse({
      courseId: s.course.id,
      decision: "PUBLISHED",
      seen: await s.seen(),
    });
    expect(approved?.serverError).toBeUndefined();
    expect(await getCourseCatalog({})).toHaveLength(1);
    actAs(s.owner);
    const editor = textOf(await renderPage(CourseEditorPage({ params: Promise.resolve(s.ids) })));
    expect(editor).not.toContain(REASON);
  });

  it("stops a cart that holds it", async () => {
    const s = await studio();
    const buyer = await createUser();
    await setCartToCourses(buyer.id, [s.course.id]);
    await s.down();
    actAs(buyer);
    expect((await createCheckout({}))?.serverError).toContain("isn't for sale at the moment");
    expect(await db.order.count()).toBe(0);
  });

  it("a checkout that was open and is paid afterwards gives nothing, and the money goes back", async () => {
    const s = await studio();
    const other = await createCourse(s.tenant.id);
    const buyer = await createUser();
    const { orderId, providerOrderRef } = await startCheckout(buyer, [s.course.id, other.course.id]);
    await s.down();

    const paid = fakeProvider.pay(providerOrderRef);
    const event = fakeProvider.orderPaidEvent(providerOrderRef);
    expect((await deliverWebhook(event, "evt_off_1")).status).toBe(200);
    actAs(buyer);
    expect((await confirmCheckout(paid))?.serverError).toContain("returning the money");
    expect((await deliverWebhook(event, "evt_off_2")).status).toBe(200);

    expect(await db.enrollment.count()).toBe(0);
    expect(await db.ledgerTransaction.count()).toBe(0);
    expect((await db.order.findUniqueOrThrow({ where: { id: orderId } })).status).toBe("EXPIRED");
    const [refund, ...more] = await db.refund.findMany();
    expect(more).toEqual([]);
    expect(refund).toMatchObject({ status: "REQUESTED", orderItemId: null });
    expect(refund!.note).toContain("taken off sale");
  });

  it("a payment made before the take-down and reported after it goes back too", async () => {
    const s = await studio();
    const buyer = await createUser();
    const { providerOrderRef } = await startCheckout(buyer, [s.course.id]);
    fakeProvider.pay(providerOrderRef);
    await s.down();
    const event = fakeProvider.orderPaidEvent(providerOrderRef);
    expect((await deliverWebhook(event, "evt_reported_late")).status).toBe(200);
    expect(await db.enrollment.count()).toBe(0);
    expect(await db.refund.findMany()).toMatchObject([{ status: "REQUESTED", orderItemId: null }]);
  });

  it("an order that was fulfilled before keeps what it bought when its webhook repeats", async () => {
    const s = await studio();
    const buyer = await createUser();
    const { providerOrderRef } = await startCheckout(buyer, [s.course.id]);
    actAs(buyer);
    expect((await confirmCheckout(fakeProvider.pay(providerOrderRef)))?.data?.status).toBe("confirmed");
    await s.down();
    const event = fakeProvider.orderPaidEvent(providerOrderRef);
    expect((await deliverWebhook(event, "evt_kept")).status).toBe(200);
    expect(await db.refund.count()).toBe(0);
    expect((await resolveCourseAccess(buyer.id, s.course.id)).access).toBe(true);
  });
});

describe("taking a project off sale", () => {
  it("removes it from the catalogue and leaves the runs that started", async () => {
    const { tenant, owner } = await createTenant();
    const student = await createUser();
    const { project, projectRun } = await createProjectRun({
      organizationId: tenant.id,
      learnerId: student.id,
    });
    expect(await getProjectCatalog({})).toHaveLength(1);
    actAs(await createUser({ role: "admin" }));
    const down = await takeOffline({ itemType: "PROJECT", itemId: project.id, reason: REASON });
    expect(down?.serverError).toBeUndefined();
    expect(await getProjectCatalog({})).toEqual([]);
    expect(await db.projectRun.findUniqueOrThrow({ where: { id: projectRun.id } })).toEqual(projectRun);
    const notice = await db.notification.findFirstOrThrow({ where: { userId: owner.id } });
    expect(notice.actionUrl).toBe(`/studio/${tenant.slug}/projects/${project.id}`);
  });
});

describe("the page before it is on sale", () => {
  it("opens for the studio's teachers and staff, with nothing to buy, and for nobody else", async () => {
    const s = await studio("DRAFT");
    for (const person of [s.owner, await join(s.tenant.id, "ORG_INSTRUCTOR"), s.admin]) {
      const html = await s.page(person);
      expect(textOf(html)).toContain(s.course.title);
      expect(textOf(html)).toContain("Preview.");
      expect(html).toMatch(/<fieldset disabled/);
    }
    const student = await createUser();
    await enrol(student, s.course.id);
    const others = [
      null,
      student,
      await join(s.tenant.id, "ORG_STUDENT"),
      (await createTenant()).owner,
    ];
    for (const person of others) await expect(s.page(person)).rejects.toThrow("NOT_FOUND");
  });

  it("shows no preview note once it is on sale", async () => {
    const s = await studio();
    const html = await s.page(null);
    expect(textOf(html)).not.toContain("Preview.");
    expect(html).not.toMatch(/<fieldset disabled/);
  });
});

describe("staff read a course before they decide", () => {
  const staffPage = (courseId: string, lesson?: string, since?: string) =>
    renderPage(
      CourseForStaffPage({
        params: Promise.resolve({ courseId }),
        searchParams: Promise.resolve({ lesson, since }),
      }),
    );
  /** The revision in an address of the page. */
  const sinceOf = (address: string) => /since=(\d+-\d+)/.exec(address)![1]!;
  /** Opens the page as staff do from the list: it puts the revision it starts with in its address. */
  const startReview = async (courseId: string) =>
    sinceOf(await staffPage(courseId).then(() => "", (err: Error) => err.message));
  const secondLesson = (s: Awaited<ReturnType<typeof studio>>) =>
    db.lesson.create({
      data: {
        organizationId: s.tenant.id,
        courseId: s.course.id,
        sectionId: s.section.id,
        type: "ARTICLE",
        title: "The second lesson",
        position: 1,
      },
    });
  const publish = (courseId: string, since: string) =>
    reviewCourse({ courseId, decision: "PUBLISHED", seen: parseRevision(since)! });

  it("a change to a lesson already read is shown on the next one, and publishing waits for another look", async () => {
    const s = await studio("DRAFT");
    const second = await secondLesson(s);
    actAs(s.owner);
    await submitCourseForReview(s.ids);
    actAs(s.admin);
    const since = await startReview(s.course.id);
    const first = await staffPage(s.course.id, s.lesson.id, since);
    expect(textOf(first)).not.toContain("after you started reading");
    // The link to the next lesson carries the same revision.
    expect(first).toContain(`lesson=${second.id}&amp;since=${since}`);

    await s.write("Slipped in after it was read.");
    actAs(s.admin);
    const next = await staffPage(s.course.id, second.id, since);
    expect(textOf(next)).toContain("The studio changed this course after you started reading");
    expect(textOf(next)).toContain(`Lesson “${s.lesson.title}”`);
    expect(textOf(next)).not.toContain("Lesson “The second lesson”");
    expect(next).toContain(`lesson=${s.lesson.id}&amp;since=${since}`);
    expect((await publish(s.course.id, since))?.serverError).toContain("after you opened the page");
    expect((await s.now()).status).toBe("IN_REVIEW");

    const [lookedAgain] = /<a[^>]*>I have looked again/.exec(next)!;
    const newer = sinceOf(lookedAgain);
    expect(newer).not.toBe(since);
    expect(textOf(await staffPage(s.course.id, second.id, newer))).not.toContain("after you started reading");
    expect((await publish(s.course.id, newer))?.serverError).toBeUndefined();
  });

  it("a new order of lessons or sections counts as a change", async () => {
    const s = await studio("DRAFT");
    await secondLesson(s);
    await db.courseSection.create({
      data: { organizationId: s.tenant.id, courseId: s.course.id, title: "Later", position: 1 },
    });
    actAs(s.owner);
    await submitCourseForReview(s.ids);
    const moves = [
      { kind: "LESSON", id: s.lesson.id },
      { kind: "SECTION", id: s.section.id },
    ] as const;
    for (const move of moves) {
      actAs(s.admin);
      const since = await startReview(s.course.id);
      actAs(s.owner);
      const moved = await reorderEntity({ ...s.ids, ...move, direction: "DOWN" });
      expect(moved?.serverError).toBeUndefined();
      actAs(s.admin);
      expect((await publish(s.course.id, since))?.serverError).toContain("after you opened the page");
    }
    expect((await publish(s.course.id, await startReview(s.course.id)))?.serverError).toBeUndefined();
    actAs(s.owner);
    await reorderEntity({ ...s.ids, ...moves[0], direction: "UP" });
    expect(await s.open()).toMatchObject([{ courseId: s.course.id, kinds: ["LESSONS"] }]);
    // The first one cannot move further up, so nothing changed.
    const [row] = await s.open();
    await reorderEntity({ ...s.ids, ...moves[0], direction: "UP" });
    expect(await s.open()).toEqual([row]);
  });

  it("every lesson opens for staff only", async () => {
    const s = await studio("DRAFT");
    await s.write("The words of the lesson.");
    const second = await db.lesson.create({
      data: {
        organizationId: s.tenant.id,
        courseId: s.course.id,
        sectionId: s.section.id,
        type: "QUIZ",
        title: "Check yourself",
        position: 1,
      },
    });
    await db.quiz.create({
      data: {
        organizationId: s.tenant.id,
        lessonId: second.id,
        title: "Check yourself",
        questions: {
          create: {
            type: "SHORT_TEXT",
            prompt: "What is two plus two?",
            correctText: "four",
            position: 0,
          },
        },
      },
    });
    actAs(s.admin);
    const first = textOf(await staffPage(s.course.id));
    expect(first).toContain("The words of the lesson.");
    expect(first).toContain("Next lesson: Check yourself");
    const quiz = textOf(await staffPage(s.course.id, second.id));
    expect(quiz).toContain("What is two plus two?");
    expect(quiz).toContain("Right answer: four");
    for (const person of [s.owner, await createUser()]) {
      actAs(person);
      await expect(staffPage(s.course.id)).rejects.toThrow("REDIRECT:");
    }
  });

  it("an approval is refused when a lesson changed after the page was opened", async () => {
    const s = await studio("DRAFT");
    actAs(s.owner);
    await submitCourseForReview(s.ids);
    const old = await s.seen();
    expect((await s.write("Not what staff read."))?.serverError).toBeUndefined();
    actAs(s.admin);
    const publish = async (seen: Awaited<ReturnType<typeof s.seen>>) =>
      reviewCourse({ courseId: s.course.id, decision: "PUBLISHED", seen });
    expect((await publish(old))?.serverError).toContain("after you opened the page");
    expect((await s.now()).status).toBe("IN_REVIEW");
    expect((await publish(await s.seen()))?.serverError).toBeUndefined();
    // The approval covers it, so it is not on the list of changes as well.
    expect(await s.open()).toEqual([]);
  });

  it("a course sent back keeps the reason for the studio", async () => {
    const s = await studio("DRAFT");
    actAs(s.owner);
    await submitCourseForReview(s.ids);
    actAs(s.admin);
    const back = await reviewCourse({
      courseId: s.course.id,
      decision: "DRAFT",
      reason: REASON,
      seen: await s.seen(),
    });
    expect(back?.serverError).toBeUndefined();
    expect(await db.contentDecision.findFirstOrThrow()).toMatchObject({
      kind: "SENT_BACK",
      reason: REASON,
      courseId: s.course.id,
      decidedById: s.admin.id,
    });
    const notice = await db.notification.findFirstOrThrow({ where: { userId: s.owner.id } });
    expect(notice.title).toContain("was sent back");
  });
});

describe("the list of what changed after approval", () => {
  it("has one row per course until staff have seen it, and then a new one", async () => {
    const s = await studio();
    await s.write("First edit.");
    const [before] = await s.open();
    const teacher = await join(s.tenant.id, "ORG_INSTRUCTOR");
    await s.write("Second edit.", teacher);
    actAs(s.owner);
    await setCourseInstructors({ ...s.ids, userIds: [teacher.id] });
    const [row, ...more] = await s.open();
    expect(more).toEqual([]);
    expect(row).toMatchObject({ id: before!.id, kinds: ["LESSONS", "NAMES"], lastChangedById: s.owner.id });
    expect(row!.lastChangedAt.getTime()).toBeGreaterThan(before!.lastChangedAt.getTime());
    expect(row!.firstChangedAt).toEqual(before!.firstChangedAt);

    actAs(s.admin);
    const list = async () =>
      textOf(await renderPage(ModerationPage({ searchParams: Promise.resolve({ q: s.course.slug }) })));
    expect(await list()).toContain("lessons, instructor or author");
    const mark = (lastChangedAt: Date) => markChangeSeen({ changeId: row!.id, lastChangedAt });
    expect((await mark(before!.lastChangedAt))?.serverError).toContain("changed again");
    expect(await db.auditLog.count({ where: { action: "content.change_seen" } })).toBe(0);
    expect((await mark(row!.lastChangedAt))?.serverError).toBeUndefined();
    const logged = await db.auditLog.findMany({
      where: { action: "content.change_seen" },
      include: { changes: true },
    });
    expect(logged).toMatchObject([
      { actorId: s.admin.id, entityId: row!.id, changes: [{ after: "LESSONS,NAMES" }] },
    ]);
    expect(await list()).toContain("Nothing new.");

    await s.write("Third edit.");
    const [next] = await s.open();
    expect(next).toMatchObject({ kinds: ["LESSONS"] });
    expect(next!.id).not.toBe(row!.id);
    expect(await db.contentChange.count()).toBe(2);
  });

  it("two edits at once end in one row", async () => {
    const s = await studio();
    const results = await Promise.all([s.write("One."), s.write("Two."), s.write("Three.")]);
    expect(results.map((r) => r?.serverError)).toEqual([undefined, undefined, undefined]);
    expect(await s.open()).toHaveLength(1);
  });

  it("an edit that is being saved while staff mark the row stays on the list", async () => {
    const s = await studio();
    await s.write("Seen by staff.");
    const [row] = await s.open();
    const marking = await db.$transaction(async (tx) => {
      // The edit: it holds the row and has not committed yet.
      await tx.contentChange.update({
        where: { id: row!.id },
        data: { lastChangedAt: new Date(row!.lastChangedAt.getTime() + 5) },
      });
      actAs(s.admin);
      const answer = markChangeSeen({ changeId: row!.id, lastChangedAt: row!.lastChangedAt });
      await someoneWaits();
      return { answer };
    });
    expect((await marking.answer)?.serverError).toContain("changed again");
    expect(await s.open()).toHaveLength(1);
  });

  it("a draft is not on it, and a save that changes no words is not either", async () => {
    const draft = await studio("DRAFT");
    await draft.write("Nobody can buy this yet.");
    const live = await studio();
    const save = (title: string) => {
      actAs(live.owner);
      return updateCourseSettings({
        ...live.ids,
        title,
        level: "BEGINNER",
        visibility: "MARKETPLACE",
        selfPacedEnabled: true,
        liveEnabled: false,
        certificateEnabled: true,
      });
    };
    expect((await save(live.course.title))?.serverError).toBeUndefined();
    expect(await db.contentChange.count()).toBe(0);
    await save("Another title");
    expect(await live.open()).toMatchObject([{ courseId: live.course.id, kinds: ["TITLE"] }]);
  });

  it("a deleted lesson, a project's title and an organization's name are on it", async () => {
    const s = await studio();
    actAs(s.owner);
    const deleted = await deleteEntity({ ...s.ids, kind: "LESSON", id: s.lesson.id });
    expect(deleted?.serverError).toBeUndefined();
    const { project } = await createProjectRun({
      organizationId: s.tenant.id,
      learnerId: (await createUser()).id,
    });
    actAs(s.owner);
    const renamed = await updateProjectBasics({
      tenantSlug: s.tenant.slug,
      projectId: project.id,
      title: "A new title",
      summary: "A summary that is long enough to save.",
      techStack: project.techStack,
      visibility: "MARKETPLACE",
    });
    expect(renamed?.serverError).toBeUndefined();
    await updateTenantSettings({ tenantSlug: s.tenant.slug, displayName: "A New Name" });
    const rows = await db.contentChange.findMany({ orderBy: { firstChangedAt: "asc" } });
    expect(rows.map(({ courseId, projectId, kinds }) => ({ courseId, projectId, kinds }))).toEqual([
      { courseId: s.course.id, projectId: null, kinds: ["LESSONS"] },
      { courseId: null, projectId: project.id, kinds: ["TITLE", "PAGE_TEXT"] },
      { courseId: null, projectId: null, kinds: ["ORGANIZATION_NAME"] },
    ]);
  });

  it("a save compares with what another save has just written, not with what it read before", async () => {
    const s = await studio();
    const { project } = await createProjectRun({
      organizationId: s.tenant.id,
      learnerId: (await createUser()).id,
    });
    const buyer = await createTenant({ type: "COLLEGE" });
    const program = {
      tenantSlug: buyer.tenant.slug,
      title: "Programme",
      slug: "programme",
      coBrandPartnerName: "First Partner",
    };
    actAs(buyer.owner);
    const programId = (await upsertProgram(program))?.data?.programId;
    await db.contentChange.deleteMany();

    /** `other` renames and commits while `save`, which puts the old name back, waits for it. */
    const overlap = async (
      other: (tx: Prisma.TransactionClient) => Promise<unknown>,
      save: () => Promise<{ serverError?: string } | undefined>,
    ) => {
      const { answer } = await db.$transaction(async (tx) => {
        await other(tx);
        const answer = save();
        await someoneWaits();
        return { answer };
      });
      expect((await answer)?.serverError).toBeUndefined();
      const [row] = await db.contentChange.findMany();
      await db.contentChange.deleteMany();
      return row?.kinds;
    };
    const rename = (id: string) => (tx: Prisma.TransactionClient) =>
      tx.product.update({ where: { id }, data: { title: "Renamed meanwhile" } });

    const course = await overlap(rename(s.course.id), () =>
      runAs(s.owner, () =>
        updateCourseSettings({
          ...s.ids,
          title: s.course.title,
          level: "BEGINNER",
          visibility: "MARKETPLACE",
          selfPacedEnabled: true,
          liveEnabled: false,
          certificateEnabled: true,
        }),
      ),
    );
    expect(course).toEqual(["TITLE"]);

    const product = await db.product.findUniqueOrThrow({ where: { id: project.id } });
    const summary = "A summary that is long enough to save.";
    await db.product.update({ where: { id: project.id }, data: { summary } });
    const renamed = await overlap(rename(project.id), () =>
      runAs(s.owner, () =>
        updateProjectBasics({
          tenantSlug: s.tenant.slug,
          projectId: project.id,
          title: product.title,
          summary,
          techStack: project.techStack,
          visibility: "MARKETPLACE",
        }),
      ),
    );
    expect(renamed).toEqual(["TITLE"]);

    const { id, slug, displayName } = s.tenant;
    const organization = await overlap(
      (tx) => tx.organization.update({ where: { id }, data: { displayName: "Renamed meanwhile" } }),
      () => runAs(s.owner, () => updateTenantSettings({ tenantSlug: slug, displayName })),
    );
    expect(organization).toEqual(["ORGANIZATION_NAME"]);

    const partner = await overlap(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "organizations" WHERE "id" = ${buyer.tenant.id}::uuid FOR NO KEY UPDATE`;
        await tx.certificateTemplate.updateMany({
          where: { organizationId: buyer.tenant.id },
          data: { coBrandPartnerName: "Second Partner" },
        });
      },
      () => runAs(buyer.owner, () => upsertProgram({ ...program, programId })),
    );
    expect(partner).toEqual(["PARTNER_NAME"]);
  });

  it("taking the course off sale settles its row", async () => {
    const s = await studio();
    await s.write("Something that should not be here.");
    await s.down();
    expect(await s.open()).toEqual([]);
  });

  it("the database refuses a second open row, a decision about nothing, and another studio's course", async () => {
    const [mine, theirs] = [await studio(), await studio()];
    await mine.write("Edited.");
    const [row] = await mine.open();
    await expect(
      db.contentChange.create({ data: { ...row!, id: crypto.randomUUID() } }),
    ).rejects.toThrow();
    const decision = {
      organizationId: mine.tenant.id,
      kind: "TAKEN_DOWN" as const,
      reason: REASON,
      decidedById: mine.admin.id,
    };
    await expect(db.contentDecision.create({ data: decision })).rejects.toThrow();
    await expect(
      db.contentDecision.create({ data: { ...decision, courseId: theirs.course.id } }),
    ).rejects.toThrow();
  });
});

describe("removing from a discussion", () => {
  async function discussion() {
    const s = await studio();
    const [asker, replier] = [await createUser(), await createUser()];
    for (const person of [asker, replier]) await enrol(person, s.course.id);
    const thread = await db.discussionThread.create({
      data: {
        organizationId: s.tenant.id,
        scopeType: "COURSE",
        courseId: s.course.id,
        authorId: asker.id,
        title: "How does it work?",
        body: "I do not see it.",
        replyCount: 2,
      },
    });
    const reply = (body: string) =>
      db.discussionPost.create({ data: { threadId: thread.id, authorId: replier.id, body } });
    const [bad, good] = [await reply("Call me at home."), await reply("Read lesson one.")];
    const read = async (viewer: TestUser) => {
      actAs(viewer);
      const params = Promise.resolve({ courseId: s.course.id, threadId: thread.id });
      return textOf(await renderPage(ThreadPage({ params })));
    };
    return { ...s, asker, replier, thread, bad, good, read };
  }

  it("takes away one reply, tells its author, and opens the question again when it was the answer", async () => {
    const d = await discussion();
    await db.discussionThread.update({
      where: { id: d.thread.id },
      data: { status: "RESOLVED", acceptedPostId: d.bad.id },
    });
    // Staff read it without joining the course, and only they see the button.
    expect(await d.read(d.admin)).toContain("Remove this reply");
    expect(await d.read(d.asker)).not.toContain("Remove this");

    const remove = () => removeDiscussion({ what: "POST", id: d.bad.id, reason: "PERSONAL_DATA" });
    for (const person of [d.asker, d.owner]) {
      actAs(person);
      expect((await remove())?.serverError).toBe("Admin access required.");
    }
    actAs(d.admin);
    expect((await remove())?.serverError).toBeUndefined();
    expect((await remove())?.serverError).toContain("already been removed");

    const text = await d.read(d.asker);
    expect(text).not.toContain("Call me at home.");
    expect(text).toContain("Read lesson one.");
    expect(await db.discussionThread.findUniqueOrThrow({ where: { id: d.thread.id } })).toMatchObject({
      status: "OPEN",
      acceptedPostId: null,
      replyCount: 1,
    });
    const [notice, ...more] = await db.notification.findMany({ where: { userId: d.replier.id } });
    expect(more).toEqual([]);
    expect(notice!.body).toContain("personal data");
    expect(await db.auditLog.count({ where: { action: "discussion.post_removed" } })).toBe(1);
  });

  it("a reply to a question that is being removed is refused", async () => {
    const d = await discussion();
    const { answer } = await db.$transaction(async (tx) => {
      await tx.discussionThread.update({ where: { id: d.thread.id }, data: { status: "REMOVED" } });
      actAs(d.replier);
      const answer = replyToThread({ threadId: d.thread.id, body: "Too late." });
      await someoneWaits();
      return { answer };
    });
    expect((await answer)?.serverError).toBe("Thread is not open.");
    expect(await db.discussionPost.count({ where: { body: "Too late." } })).toBe(0);
  });

  it("a reply that is being removed cannot become the answer", async () => {
    const d = await discussion();
    const { answer } = await db.$transaction(async (tx) => {
      await tx.discussionPost.update({ where: { id: d.bad.id }, data: { status: "REMOVED" } });
      actAs(d.asker);
      const answer = acceptAnswer({ threadId: d.thread.id, postId: d.bad.id });
      await someoneWaits();
      return { answer };
    });
    expect((await answer)?.serverError).toBe("Answer not found.");
    const { status, acceptedPostId } = await db.discussionThread.findUniqueOrThrow({
      where: { id: d.thread.id },
    });
    expect({ status, acceptedPostId }).toEqual({ status: "OPEN", acceptedPostId: null });
  });

  it("takes away a question with everything under it", async () => {
    const d = await discussion();
    actAs(d.admin);
    const removed = await removeDiscussion({
      what: "THREAD",
      id: d.thread.id,
      reason: "HARASSMENT_OR_FRAUD",
    });
    expect(removed?.serverError).toBeUndefined();
    for (const person of [d.asker, d.admin]) await expect(d.read(person)).rejects.toThrow("NOT_FOUND");
    expect(await db.notification.count({ where: { userId: d.asker.id } })).toBe(1);
  });
});
