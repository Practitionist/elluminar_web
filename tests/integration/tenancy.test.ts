import { describe, expect, it } from "vitest";

import { addToCart } from "@/actions/cart";
import {
  deleteEntity,
  reorderEntity,
  upsertAssignment,
  upsertLesson,
  upsertQuiz,
  upsertSection,
} from "@/actions/course";
import { createTenantCoupon } from "@/actions/ops";
import { resolveCartPricing } from "@/lib/commerce/pricing";
import { db } from "@/lib/db";

import { createCourse, createTenant, createUser, setCartToCourses } from "./support/fixtures";
import { actAs } from "./support/session";

/**
 * Two creator tenants. The attacker owns `mine`; every case passes the
 * attacker's own tenant and course (so the tenant and course checks pass) and
 * a child id belonging to the victim. Any signed-in user can create a creator
 * tenant, so "attacker" here is anyone with an account.
 */
async function twoTenants() {
  const attacker = await createTenant();
  const victim = await createTenant();
  const mine = await createCourse(attacker.tenant.id);
  const theirs = await createCourse(victim.tenant.id);
  actAs(attacker.owner);
  return {
    attacker,
    victim,
    mine,
    theirs,
    base: { tenantSlug: attacker.tenant.slug, courseId: mine.course.id },
  };
}

async function snapshot(theirs: Awaited<ReturnType<typeof createCourse>>) {
  const [section, lesson, quiz, assignment, lessonsInSection] = await Promise.all([
    db.courseSection.findUnique({ where: { id: theirs.section.id } }),
    db.lesson.findUnique({ where: { id: theirs.lesson.id } }),
    db.quiz.count({ where: { lessonId: theirs.lesson.id } }),
    db.courseAssignment.count({ where: { lessonId: theirs.lesson.id } }),
    db.lesson.count({ where: { sectionId: theirs.section.id } }),
  ]);
  return {
    sectionTitle: section?.title ?? null,
    lessonTitle: lesson?.title ?? null,
    lessonPosition: lesson?.position ?? null,
    quiz,
    assignment,
    lessonsInSection,
  };
}

describe("course authoring cannot reach another tenant's content", () => {
  const cases: Array<
    [
      string,
      (
        ctx: Awaited<ReturnType<typeof twoTenants>>,
      ) => Promise<{ serverError?: string } | undefined>,
    ]
  > = [
    [
      "delete a foreign section",
      ({ base, theirs }) => deleteEntity({ ...base, kind: "SECTION", id: theirs.section.id }),
    ],
    [
      "delete a foreign lesson",
      ({ base, theirs }) => deleteEntity({ ...base, kind: "LESSON", id: theirs.lesson.id }),
    ],
    [
      "rename a foreign section",
      ({ base, theirs }) =>
        upsertSection({ ...base, sectionId: theirs.section.id, title: "pwned" }),
    ],
    [
      "overwrite a foreign lesson",
      ({ base, mine, theirs }) =>
        upsertLesson({
          ...base,
          sectionId: mine.section.id,
          lessonId: theirs.lesson.id,
          type: "ARTICLE",
          title: "pwned",
        }),
    ],
    [
      "plant a lesson in a foreign section",
      ({ base, theirs }) =>
        upsertLesson({ ...base, sectionId: theirs.section.id, type: "ARTICLE", title: "planted" }),
    ],
    [
      "reorder a foreign section",
      ({ base, theirs }) =>
        reorderEntity({ ...base, kind: "SECTION", id: theirs.section.id, direction: "DOWN" }),
    ],
    [
      "reorder a foreign lesson",
      ({ base, theirs }) =>
        reorderEntity({ ...base, kind: "LESSON", id: theirs.lesson.id, direction: "DOWN" }),
    ],
    [
      "attach a quiz to a foreign lesson",
      ({ base, theirs }) => upsertQuiz({ ...base, lessonId: theirs.lesson.id, title: "pwned" }),
    ],
  ];

  it.each(cases)("cannot %s", async (_name, attempt) => {
    const ctx = await twoTenants();
    const before = await snapshot(ctx.theirs);

    const result = await attempt(ctx);

    expect(result?.serverError, "the action must refuse").toBeTruthy();
    expect(await snapshot(ctx.theirs)).toEqual(before);
  });

  it("cannot attach an assignment to a foreign lesson", async () => {
    const ctx = await twoTenants();
    const input = {
      ...ctx.base,
      lessonId: ctx.theirs.lesson.id,
      title: "pwned",
    } as Parameters<typeof upsertAssignment>[0];

    const result = await upsertAssignment(input);

    // Either validation or the ownership check may refuse; what matters is
    // that nothing was written against the other tenant's lesson.
    expect(result?.data).toBeUndefined();
    expect(await db.courseAssignment.count({ where: { lessonId: ctx.theirs.lesson.id } })).toBe(0);
  });

  it("still lets a tenant edit its own content", async () => {
    const { base, mine } = await twoTenants();

    const renamed = await upsertSection({ ...base, sectionId: mine.section.id, title: "Renamed" });
    expect(renamed?.serverError).toBeUndefined();
    expect(
      (await db.courseSection.findUniqueOrThrow({ where: { id: mine.section.id } })).title,
    ).toBe("Renamed");

    const removed = await deleteEntity({ ...base, kind: "LESSON", id: mine.lesson.id });
    expect(removed?.serverError).toBeUndefined();
    expect(await db.lesson.count({ where: { id: mine.lesson.id } })).toBe(0);
  });

  it("refuses a user who is not a member, with the same words as a missing tenant", async () => {
    const { victim, theirs } = await twoTenants();
    const outsider = await createUser();
    actAs(outsider);

    const result = await upsertSection({
      tenantSlug: victim.tenant.slug,
      courseId: theirs.course.id,
      title: "pwned",
    });

    expect(result?.serverError).toBe("Organisation not found.");
  });
});

describe("tenant status", () => {
  it("a suspended tenant can do nothing", async () => {
    const { tenant, owner } = await createTenant({ status: "SUSPENDED" });
    const { course } = await createCourse(tenant.id);
    actAs(owner);

    const result = await upsertSection({
      tenantSlug: tenant.slug,
      courseId: course.id,
      title: "New",
    });

    expect(result?.serverError).toBe("This organisation is suspended.");
    expect(await db.courseSection.count({ where: { courseId: course.id } })).toBe(1);
  });

  it("an applicant may draft but may not mint coupons", async () => {
    const { tenant, owner } = await createTenant({ status: "APPLIED" });
    const { course } = await createCourse(tenant.id, { status: "DRAFT" });
    actAs(owner);

    const drafted = await upsertSection({
      tenantSlug: tenant.slug,
      courseId: course.id,
      title: "Draft",
    });
    expect(drafted?.serverError).toBeUndefined();

    const coupon = await createTenantCoupon({
      tenantSlug: tenant.slug,
      code: "EARLY50",
      name: "Early bird",
      discountType: "PERCENT",
      percentOff: 50,
    });
    expect(coupon?.serverError).toBe("This needs your organisation to be approved first.");
    expect(await db.coupon.count()).toBe(0);
  });
});

describe("a coupon", () => {
  it.each([
    ["PERCENT", { percentBps: 1250, amountMinor: null, currency: null }],
    ["FIXED_AMOUNT", { percentBps: null, amountMinor: 20_000n, currency: "INR" }],
  ] as const)("of type %s ignores the other type's figure when the form sends both", async (discountType, stored) => {
    const { tenant, owner } = await createTenant();
    actAs(owner);
    const created = await createTenantCoupon({
      tenantSlug: tenant.slug,
      code: "BOTH",
      name: "Both filled in",
      discountType,
      percentOff: 12.5,
      amountOffRupees: 200,
    });
    expect(created?.serverError).toBeUndefined();
    expect(await db.coupon.findFirstOrThrow()).toMatchObject(stored);
  });
});

describe("selling", () => {
  it("a draft or private course cannot be added to a cart by id", async () => {
    const { tenant } = await createTenant();
    const draft = await createCourse(tenant.id, { status: "DRAFT" });
    const hidden = await createCourse(tenant.id, { visibility: "PRIVATE" });
    actAs(await createUser());

    for (const courseId of [draft.course.id, hidden.course.id]) {
      const result = await addToCart({ itemType: "COURSE", courseId });
      expect(result?.serverError).toBe("That course isn't available.");
    }
    expect(await db.cartItem.count()).toBe(0);
  });

  it("a tenant's coupon never discounts another tenant's line", async () => {
    const a = await createTenant();
    const b = await createTenant();
    const fromA = await createCourse(a.tenant.id, { priceMinor: 100_000n });
    const fromB = await createCourse(b.tenant.id, { priceMinor: 100_000n });
    await db.coupon.create({
      data: {
        code: "AONLY",
        name: "A only",
        organizationId: a.tenant.id,
        discountType: "PERCENT",
        percentBps: 5000,
        // A scope item naming another organization must not widen the owner's coupon.
        scopeItems: { create: [{ kind: "ORGANIZATION", organizationId: b.tenant.id }] },
      },
    });
    const learner = await createUser();
    const cart = await setCartToCourses(learner.id, [fromA.course.id, fromB.course.id]);

    const pricing = await resolveCartPricing(cart.id, { userId: learner.id, couponCode: "AONLY" });

    const line = (courseId: string) => pricing.lines.find((l) => l.productId === courseId)!;
    expect(line(fromA.course.id).couponDiscountMinor).toBe(50_000n);
    expect(line(fromB.course.id).couponDiscountMinor).toBe(0n);
  });

  it("is taken only by the same code in any case, not by one an underscore could stand for", async () => {
    const { tenant, owner } = await createTenant();
    actAs(owner);
    const make = (code: string) =>
      createTenantCoupon({
        tenantSlug: tenant.slug,
        code,
        name: "Offer",
        discountType: "PERCENT",
        percentOff: 10,
      });
    expect((await make("SAVE-10"))?.serverError).toBeUndefined();
    expect((await make("SAVE_10"))?.serverError).toBeUndefined();
    expect((await make("save_10"))?.serverError).toBe("That code is taken.");
  });
});
