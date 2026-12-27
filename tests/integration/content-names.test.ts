import { describe, expect, it } from "vitest";

import { chooseContentNamePublic } from "@/actions/consent";
import { setCourseInstructors } from "@/actions/course";
import { removeMember } from "@/actions/members";
import { setProjectAuthor } from "@/actions/projects";
import CoursePage from "@/app/(marketing)/courses/[tenantSlug]/[courseSlug]/page";
import ProjectPage from "@/app/(marketing)/projects/[tenantSlug]/[projectSlug]/page";
import type { OrganizationRole } from "@/generated/prisma/enums";
import { loadOwnNaming } from "@/lib/content-names";
import { db } from "@/lib/db";

import { renderPage, textOf } from "../support/render";
import {
  createCourse,
  createProjectRun,
  createTenant,
  createUser,
  type TestUser,
} from "./support/fixtures";
import { someoneWaits } from "./support/overlap";
import { actAs } from "./support/session";

/** Who teaches a course and who wrote a project: who may be named, by whom, and what the public sees. */

async function studio() {
  const { tenant, owner } = await createTenant();
  const { course } = await createCourse(tenant.id);
  const run = await createProjectRun({ organizationId: tenant.id, learnerId: (await createUser()).id });
  const project = await db.product.update({
    where: { id: run.project.id },
    data: { status: "PUBLISHED", visibility: "MARKETPLACE" },
  });
  const join = async (role: OrganizationRole = "ORG_INSTRUCTOR") => {
    const user = await createUser();
    await db.membership.create({ data: { organizationId: tenant.id, userId: user.id, role } });
    return user;
  };
  const membershipOf = (user: TestUser) => ({
    organizationId_userId: { organizationId: tenant.id, userId: user.id },
  });
  const teach = (...people: TestUser[]) =>
    setCourseInstructors({
      tenantSlug: tenant.slug,
      courseId: course.id,
      userIds: people.map((p) => p.id),
    });
  const wrote = (person: TestUser | null) =>
    setProjectAuthor({
      tenantSlug: tenant.slug,
      projectId: project.id,
      userId: person?.id ?? null,
    });
  /** What someone reads, or a visitor who is not signed in. */
  const pages = async (viewer: TestUser | null = null) => {
    actAs(viewer);
    const params = { tenantSlug: tenant.slug };
    return {
      course: textOf(
        await renderPage(
          CoursePage({ params: Promise.resolve({ ...params, courseSlug: course.slug }) }),
        ),
      ),
      project: textOf(
        await renderPage(
          ProjectPage({ params: Promise.resolve({ ...params, projectSlug: project.slug }) }),
        ),
      ),
    };
  };
  return { tenant, owner, course, project, join, membershipOf, teach, wrote, pages };
}

const agree = async (person: TestUser, show = true) => {
  actAs(person);
  return chooseContentNamePublic({ show });
};

describe("what the public pages show", () => {
  it("content without names looks as it did", async () => {
    const s = await studio();
    const { course, project } = await s.pages();
    expect(course).toContain(`By ${s.tenant.displayName}`);
    expect(course).not.toContain("Taught by");
    expect(project).toContain(`By ${s.tenant.displayName}`);
    expect(project).not.toContain("Written by");
  });

  it("a name appears only while its person agrees, in the studio's order", async () => {
    const s = await studio();
    const [first, second] = [await s.join(), await s.join("ORG_ADMIN")];
    actAs(s.owner);
    expect((await s.teach(second, first))?.serverError).toBeUndefined();
    expect((await s.wrote(first))?.serverError).toBeUndefined();

    let seen = await s.pages();
    for (const text of [seen.course, seen.project]) {
      expect(text).toContain(s.tenant.displayName);
      expect(text).not.toContain(first.name);
      expect(text).not.toContain(second.name);
    }

    await agree(first);
    seen = await s.pages();
    expect(seen.course).toContain(`Taught by ${first.name}`);
    expect(seen.course).not.toContain(second.name);
    expect(seen.project).toContain(`Written by ${first.name}`);
    expect(seen.project).not.toContain(first.email);

    await agree(second);
    expect((await s.pages()).course).toContain(`Taught by ${second.name} and ${first.name}`);

    await agree(first, false);
    seen = await s.pages();
    expect(seen.course).toContain(`Taught by ${second.name}`);
    expect(seen.course).not.toContain(first.name);
    expect(seen.project).not.toContain("Written by");
    expect(
      await db.consentRecord.count({ where: { purpose: "CONTENT_NAME_PUBLIC", userId: first.id } }),
    ).toBe(2);
  });

  it("someone who leaves stops being an instructor and stays the author, until they object", async () => {
    const s = await studio();
    const person = await s.join();
    actAs(s.owner);
    await s.teach(person);
    await s.wrote(person);
    await agree(person);
    const membership = await db.membership.findUniqueOrThrow({ where: s.membershipOf(person) });
    actAs(s.owner);
    const removed = await removeMember({ tenantSlug: s.tenant.slug, membershipId: membership.id });
    expect(removed?.serverError).toBeUndefined();

    let seen = await s.pages();
    expect(seen.course).not.toContain(person.name);
    expect(seen.project).toContain(`Written by ${person.name}`);
    expect((await loadOwnNaming(person.id))?.pages.map((p) => p.id)).toEqual([s.project.id]);

    // Outside the studio they still reach the switch.
    expect((await agree(person, false))?.serverError).toBeUndefined();
    seen = await s.pages();
    expect(seen.project).not.toContain(person.name);
  });

  it("pages that not everyone can open name nobody, and a former author does not read their new titles", async () => {
    const s = await studio();
    const person = await s.join();
    actAs(s.owner);
    await s.teach(person);
    await s.wrote(person);
    await agree(person);
    const listed = async () => (await loadOwnNaming(person.id))?.pages.map((p) => p.id).sort();
    expect(await listed()).toEqual([s.course.id, s.project.id].sort());

    const everything = async () => {
      const seen = await s.pages(s.owner);
      return seen.course + seen.project;
    };
    expect(await everything()).toContain(person.name);
    await db.product.update({ where: { id: s.course.id }, data: { visibility: "PRIVATE" } });
    await db.product.update({
      where: { id: s.project.id },
      data: { visibility: "PRIVATE", title: "Renamed in private" },
    });
    expect(await everything()).toContain("Renamed in private");
    expect(await everything()).not.toContain(person.name);

    await db.membership.update({ where: s.membershipOf(person), data: { status: "REMOVED" } });
    expect(await loadOwnNaming(person.id)).toMatchObject({ shown: true, pages: [] });
  });

  it("a suspended member, and a banned or erased account, is not named", async () => {
    const s = await studio();
    const person = await s.join();
    actAs(s.owner);
    await s.teach(person);
    await s.wrote(person);
    await agree(person);
    const hidden = async () => {
      const { course, project } = await s.pages();
      return !course.includes(person.name) && !project.includes(person.name);
    };
    expect(await hidden()).toBe(false);
    const where = s.membershipOf(person);
    await db.membership.update({ where, data: { status: "SUSPENDED" } });
    expect(await hidden()).toBe(true);
    await db.membership.update({ where, data: { status: "ACTIVE" } });
    await db.user.update({ where: { id: person.id }, data: { banned: true } });
    expect(await hidden()).toBe(true);
    await db.user.update({ where: { id: person.id }, data: { banned: false, erasedAt: new Date() } });
    expect(await hidden()).toBe(true);
  });
});

describe("who may be named, and by whom", () => {
  it("only the owner or an admin chooses", async () => {
    const s = await studio();
    const [teacher, admin] = [await s.join(), await s.join("ORG_ADMIN")];
    actAs(teacher);
    expect((await s.teach(teacher))?.serverError).toContain("permission");
    expect((await s.wrote(teacher))?.serverError).toContain("permission");
    actAs(admin);
    expect((await s.teach(teacher))?.serverError).toBeUndefined();
    expect((await s.wrote(teacher))?.serverError).toBeUndefined();
    expect(
      await db.auditLog.count({
        where: { action: { in: ["course.instructors_changed", "project.author_changed"] } },
      }),
    ).toBe(2);
  });

  it("refuses a member who does not teach, someone who left, and a stranger", async () => {
    const s = await studio();
    const [member, left] = [await s.join("ORG_STUDENT"), await s.join()];
    await db.membership.update({ where: s.membershipOf(left), data: { status: "REMOVED" } });
    const stranger = (await createTenant()).owner;
    actAs(s.owner);
    for (const person of [member, left, stranger]) {
      expect((await s.teach(s.owner, person))?.serverError).toContain("Only people on your team");
      expect((await s.wrote(person))?.serverError).toContain("Only people on your team");
    }
    expect(await db.courseInstructor.count()).toBe(0);
    expect((await db.project.findUniqueOrThrow({ where: { id: s.project.id } })).authorId).toBeNull();
  });

  it("refuses someone whose membership is ending at that moment", async () => {
    const s = await studio();
    const name = { author: s.wrote, instructor: s.teach };
    for (const as of ["author", "instructor"] as const) {
      const person = await s.join();
      const named = await db.$transaction(async (tx) => {
        await tx.membership.update({ where: s.membershipOf(person), data: { status: "REMOVED" } });
        actAs(s.owner);
        const answer = name[as](person);
        await someoneWaits();
        return { answer };
      });
      expect((await named.answer)?.serverError).toContain("Only people on your team");
    }
    expect(await db.courseInstructor.count()).toBe(0);
    expect((await db.project.findUniqueOrThrow({ where: { id: s.project.id } })).authorId).toBeNull();
  });

  it("says how many people a course can name", async () => {
    const s = await studio();
    actAs(s.owner);
    const userIds = Array.from({ length: 11 }, () => crypto.randomUUID());
    const result = await setCourseInstructors({
      tenantSlug: s.tenant.slug,
      courseId: s.course.id,
      userIds,
    });
    expect(result?.validationErrors?.userIds).toMatchObject({ _errors: ["Name at most 10 people."] });
  });

  it("cannot reach another studio's course or project", async () => {
    const [mine, theirs] = [await studio(), await studio()];
    actAs(mine.owner);
    const course = await setCourseInstructors({
      tenantSlug: mine.tenant.slug,
      courseId: theirs.course.id,
      userIds: [mine.owner.id],
    });
    expect(course?.serverError).toBe("Course not found.");
    const project = await setProjectAuthor({
      tenantSlug: mine.tenant.slug,
      projectId: theirs.project.id,
      userId: mine.owner.id,
    });
    expect(project?.serverError).toBe("Project not found.");
    expect(await db.courseInstructor.count()).toBe(0);
  });

  it("the database refuses someone from another studio, and the same person twice", async () => {
    const [mine, theirs] = [await studio(), await studio()];
    const row = { organizationId: mine.tenant.id, courseId: mine.course.id };
    await expect(
      db.courseInstructor.create({ data: { ...row, userId: theirs.owner.id, position: 0 } }),
    ).rejects.toThrow();
    await expect(
      db.project.update({ where: { id: mine.project.id }, data: { authorId: theirs.owner.id } }),
    ).rejects.toThrow();
    await db.courseInstructor.create({ data: { ...row, userId: mine.owner.id, position: 0 } });
    await expect(
      db.courseInstructor.create({ data: { ...row, userId: mine.owner.id, position: 1 } }),
    ).rejects.toThrow();
  });

  it("a published course and project stay published when the names change", async () => {
    const s = await studio();
    actAs(s.owner);
    await s.teach(s.owner);
    await s.wrote(s.owner);
    await s.teach();
    await s.wrote(null);
    expect(await db.courseInstructor.count()).toBe(0);
    expect((await db.product.findUniqueOrThrow({ where: { id: s.course.id } })).status).toBe(
      "PUBLISHED",
    );
    const project = await db.project.findUniqueOrThrow({
      where: { id: s.project.id },
      include: { product: true },
    });
    expect([project.product.status, project.authorId]).toEqual(["PUBLISHED", null]);
  });
});

describe("the notice to a named person", () => {
  it("goes once to each person newly named, and not for a new order or no change", async () => {
    const s = await studio();
    const [first, second] = [await s.join(), await s.join()];
    await agree(second);
    const notices = (user: TestUser) =>
      db.notification.findMany({ where: { userId: user.id, category: "CONTENT" }, orderBy: { id: "asc" } });

    actAs(s.owner);
    await s.teach(s.owner, first);
    await s.teach(s.owner, first);
    await s.teach(first, s.owner);
    await s.teach(first, s.owner, second);
    const [toFirst, ...more] = await notices(first);
    expect(more).toEqual([]);
    expect(toFirst!.title).toContain(s.tenant.displayName);
    expect(toFirst!.body).toContain(s.course.title);
    expect(toFirst!.body).toContain("only if you agree");
    expect(toFirst!.actionUrl).toBe("/account/consent");
    expect((await notices(second)).map((n) => n.body)).toEqual([
      expect.stringContaining("your name is now shown"),
    ]);

    await s.wrote(first);
    await s.wrote(first);
    const all = await notices(first);
    expect(all).toHaveLength(2);
    expect(all[1]!.body).toContain(s.project.title);

    await s.wrote(s.owner);
    await s.wrote(null);
    expect(await notices(s.owner)).toEqual([]);
  });

  it("an id in capitals is the same person", async () => {
    const s = await studio();
    actAs(s.owner);
    const shouting = { ...s.owner, id: s.owner.id.toUpperCase() };
    for (const person of [s.owner, shouting]) {
      expect((await s.teach(person))?.serverError).toBeUndefined();
      expect((await s.wrote(person))?.serverError).toBeUndefined();
    }
    expect(await db.notification.count({ where: { category: "CONTENT" } })).toBe(0);
    expect(await db.auditLog.count({ where: { action: "course.instructors_changed" } })).toBe(1);
    expect(await db.auditLog.count({ where: { action: "project.author_changed" } })).toBe(1);
  });

  it("does not say the name is shown while visitors cannot open the page", async () => {
    const s = await studio();
    const person = await s.join();
    await agree(person);
    await db.product.update({ where: { id: s.course.id }, data: { visibility: "PRIVATE" } });
    await db.product.update({
      where: { id: s.project.id },
      data: { visibility: "PRIVATE", title: "Renamed" },
    });
    actAs(s.owner);
    await s.teach(person);
    await s.wrote(person);
    const told = await db.notification.findMany({
      where: { userId: person.id, category: "CONTENT" },
      orderBy: { id: "asc" },
    });
    expect(told).toHaveLength(2);
    for (const { body } of told) {
      expect(body).toContain("once the page is public");
      expect(body).not.toContain("now shown");
    }
    expect(told[1]!.body).toContain("Renamed");
  });
});

describe("agreeing", () => {
  it("a no that arrives while a yes is still being written counts", async () => {
    const { owner } = await createTenant();
    await agree(owner);
    await agree(owner, false);
    const given = await db.consentRecord.findFirstOrThrow({ where: { decision: "GRANTED" } });
    const no = await db.$transaction(async (tx) => {
      // The other tab: it holds the person's row, and has not committed its yes.
      await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${owner.id}::uuid FOR NO KEY UPDATE`;
      await tx.consentRecord.create({
        data: {
          userId: owner.id,
          purpose: given.purpose,
          noticeVersionId: given.noticeVersionId,
          decision: "GRANTED",
          // The clock of another server can be a little ahead.
          recordedAt: new Date(Date.now() + 2000),
        },
      });
      const answer = agree(owner, false);
      await someoneWaits();
      return { answer };
    });
    expect((await no.answer)?.serverError).toBeUndefined();
    expect((await loadOwnNaming(owner.id))?.shown).toBe(false);
  });

  it("is for people who teach in a studio or are named", async () => {
    const outsider = await createUser();
    expect((await agree(outsider))?.serverError).toContain("Only an instructor or author");
    expect(await loadOwnNaming(outsider.id)).toBeNull();
    const college = await createTenant({ type: "COLLEGE" });
    expect((await agree(college.owner))?.serverError).toContain("Only an instructor or author");
    expect(await db.consentRecord.count({ where: { purpose: "CONTENT_NAME_PUBLIC" } })).toBe(0);
  });
});
