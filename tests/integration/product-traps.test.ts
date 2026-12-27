import { describe, expect, it } from "vitest";

import { addToCart } from "@/actions/cart";
import { confirmCheckout, createCheckout } from "@/actions/checkout";
import {
  reviewCourse,
  setCoursePrice,
  submitCourseForReview,
  updateCourseSettings,
  upsertCohort,
} from "@/actions/course";
import { reviewProject, setProjectAuthor, setProjectPrice, updateProjectBasics } from "@/actions/projects";
import LearnOrgPage from "@/app/(learn)/learn/org/page";
import StorefrontPage from "@/app/(storefront)/c/[tenantSlug]/page";
import { getCourseCatalog, getProjectCatalog } from "@/lib/catalog";
import { resolveItemPricing } from "@/lib/commerce/pricing";
import { db } from "@/lib/db";
import { redeemFromCreditPool } from "@/lib/enterprise/credit";

import { renderPage, textOf } from "../support/render";
import { fakeProvider } from "./support/fake-provider";
import {
  createCohort,
  createCourse,
  createProjectRun,
  createTenant,
  createUser,
  createVersion,
  type TestUser,
} from "./support/fixtures";
import { actAs, runAs } from "./support/session";

/**
 * Places where a course, its cohorts and its project cousins are easily confused. They were written against the
 * tables of before the shared product (ADR 0030) and hold after it: only the set-up may change.
 */

const DAY = 86_400_000;
const COHORT_PRICE = 777_700n;
const COURSE_PRICE = 333_300n;

/** A course on sale whose cohort's price is the older row, so that a query that forgets the difference finds it. */
async function courseWithCohort(opts: { coursePrice: boolean }) {
  const { tenant, owner } = await createTenant();
  const { course, price } = await createCourse(tenant.id, { priceMinor: COURSE_PRICE });
  await db.price.update({ where: { id: price.id }, data: { active: false } });
  const cohort = await createCohort(course, { priceMinor: COHORT_PRICE });
  if (opts.coursePrice) await db.price.update({ where: { id: price.id }, data: { active: true } });
  return { tenant, owner, course, cohort };
}

/** Someone whose college has money in a credit pool. */
async function pooledStudent() {
  const { tenant: college } = await createTenant({ type: "COLLEGE" });
  const student = await createUser();
  await db.membership.create({
    data: { organizationId: college.id, userId: student.id, role: "ORG_STUDENT" },
  });
  const pool = await db.license.create({
    data: {
      organizationId: college.id,
      kind: "CREDIT_POOL",
      seats: 0,
      startsAt: new Date(Date.now() - DAY),
      endsAt: new Date(Date.now() + 60 * DAY),
      status: "ACTIVE",
      activatedAt: new Date(),
      creditAllowanceMinor: 10_000_000n,
    },
  });
  return { student, pool };
}

const storefront = async (tenantSlug: string) =>
  textOf(await renderPage(StorefrontPage({ params: Promise.resolve({ tenantSlug }) })));

describe("the price of a cohort is not the price of its course", () => {
  it("with both, every place names the course's own", async () => {
    const { tenant, course } = await courseWithCohort({ coursePrice: true });
    const { student, pool } = await pooledStudent();

    const [entry] = await getCourseCatalog({});
    expect(entry!.card.price).toMatchObject({ label: "₹3,333" });
    const shop = await storefront(tenant.slug);
    expect(shop).toContain("₹3,333");
    expect(shop).not.toContain("₹7,777");

    actAs(student);
    const benefits = textOf(await renderPage(LearnOrgPage()));
    expect(benefits).toContain("₹3,333");
    expect(benefits).not.toContain("₹7,777");
    const quote = await resolveItemPricing({ courseId: course.id }, {});
    expect(quote.lines.map((l) => l.unitAmountMinor)).toEqual([COURSE_PRICE]);
    const redeemed = await redeemFromCreditPool({
      licenseId: pool.id,
      userId: student.id,
      itemType: "COURSE",
      courseId: course.id,
    });
    const row = await db.poolRedemption.findUniqueOrThrow({ where: { id: redeemed.redemptionId } });
    expect(row.amountMinor).toBe(COURSE_PRICE);
  });

  it("with only the cohort's, the course itself has no price anywhere", async () => {
    const { tenant, course } = await courseWithCohort({ coursePrice: false });
    const { student, pool } = await pooledStudent();

    const [entry] = await getCourseCatalog({});
    expect(JSON.stringify(entry!.card)).not.toContain("7,777");
    expect(await storefront(tenant.slug)).not.toContain("₹7,777");
    actAs(student);
    expect(textOf(await renderPage(LearnOrgPage()))).not.toContain("₹7,777");
    const quote = await resolveItemPricing({ courseId: course.id }, {});
    expect(quote.lines).toEqual([]);
    expect(quote.unavailable).toHaveLength(1);
    await expect(
      redeemFromCreditPool({
        licenseId: pool.id,
        userId: student.id,
        itemType: "COURSE",
        courseId: course.id,
      }),
    ).rejects.toThrow("Course has no price.");
  });

  it("a course with a priced cohort still needs a price of its own before it goes to staff", async () => {
    const { tenant, owner } = await createTenant();
    const { course, price } = await createCourse(tenant.id, { status: "DRAFT" });
    await db.price.update({ where: { id: price.id }, data: { active: false } });
    await createCohort(course);
    actAs(owner);
    const sent = await submitCourseForReview({ tenantSlug: tenant.slug, courseId: course.id });
    expect(sent?.serverError).toContain("Set a price first");
  });

  it("saving one leaves the other as it was", async () => {
    const { tenant, owner, course, cohort } = await courseWithCohort({ coursePrice: true });
    const amounts = async () => ({
      course: (await resolveItemPricing({ courseId: course.id }, {})).lines[0]?.unitAmountMinor,
      cohort: (await resolveItemPricing({ cohortId: cohort.id }, {})).lines[0]?.unitAmountMinor,
    });
    actAs(owner);
    const ids = { tenantSlug: tenant.slug, courseId: course.id };
    expect((await setCoursePrice({ ...ids, amountRupees: 100 }))?.serverError).toBeUndefined();
    expect(await amounts()).toEqual({ course: 10_000n, cohort: COHORT_PRICE });
    const saved = await upsertCohort({
      ...ids,
      cohortId: cohort.id,
      name: cohort.name,
      slug: cohort.slug,
      startsAt: cohort.startsAt,
      seatPriceRupees: 200,
    });
    expect(saved?.serverError).toBeUndefined();
    expect(await amounts()).toEqual({ course: 10_000n, cohort: 20_000n });
  });
});

/** Pays for what is in the cart. */
async function payForCart(buyer: TestUser) {
  actAs(buyer);
  const placed = await createCheckout({ billingStateCode: "29" });
  expect(placed?.serverError).toBeUndefined();
  const payment = await db.payment.findFirstOrThrow({ where: { orderId: placed!.data!.orderId } });
  const confirmed = await confirmCheckout(fakeProvider.pay(payment.providerOrderRef!));
  expect(confirmed?.data?.status).toBe("confirmed");
}

describe("a seat in a cohort is not the self-paced course", () => {
  it("opens the cohort only, and the course can still be put in the cart beside it", async () => {
    const { course, cohort } = await courseWithCohort({ coursePrice: true });
    const buyer = await createUser();
    actAs(buyer);
    const seat = { itemType: "COHORT_SEAT" as const, cohortId: cohort.id };
    expect((await addToCart(seat))?.serverError).toBeUndefined();
    expect(await addToCart(seat)).toMatchObject({ serverError: "Already in your cart." });
    await payForCart(buyer);
    expect(
      await db.enrollment.findMany({
        where: { userId: buyer.id },
        select: { courseId: true, cohortId: true },
      }),
    ).toEqual([{ courseId: course.id, cohortId: cohort.id }]);

    // Neither what is in the cart nor what is owned mixes the two up.
    actAs(buyer);
    expect((await addToCart(seat))?.serverError).toBeUndefined();
    const own = { itemType: "COURSE" as const, courseId: course.id };
    expect((await addToCart(own))?.serverError).toBeUndefined();
    expect((await createCheckout({ billingStateCode: "29" }))?.serverError).toContain(
      `You already own ${course.title} — ${cohort.name}`,
    );
    await db.cartItem.deleteMany({ where: { cohortId: cohort.id } });
    await payForCart(buyer);
    expect(await db.enrollment.count({ where: { userId: buyer.id, cohortId: null } })).toBe(1);
  });
});

describe("staff approve what they read", () => {
  it("an edit of the project's own fields after staff opened the page refuses the decision", async () => {
    const { tenant, owner } = await createTenant();
    const ctx = await createProjectRun({ organizationId: tenant.id, learnerId: (await createUser()).id });
    await db.price.create({
      data: { itemType: "PROJECT", projectId: ctx.project.id, amountMinor: 118_000_00n },
    });
    const version = await createVersion(
      ctx.project,
      { rubricId: ctx.rubric.id, steps: [{ title: "Step", isReviewCheckpoint: true }] },
      { approve: false },
    );
    await db.projectVersion.update({ where: { id: version.id }, data: { submittedAt: new Date() } });
    const admin = await createUser({ role: "admin" });
    const read = async () => {
      const [now, newest] = await Promise.all([
        staffSees(ctx.project.id),
        db.projectVersion.findUniqueOrThrow({ where: { id: version.id } }),
      ]);
      return { versionId: version.id, versionUpdatedAt: newest.updatedAt, licenceIds: [], ...now };
    };
    const approve = (seen: Awaited<ReturnType<typeof read>>) =>
      runAs(admin, () => reviewProject({ projectId: ctx.project.id, decision: "PUBLISHED", seen }));

    const basics = {
      tenantSlug: tenant.slug,
      projectId: ctx.project.id,
      title: "A project worth buying",
      summary: "A summary that is long enough to save.",
      techStack: ["rust"],
      visibility: "MARKETPLACE" as const,
    };
    const edits = [
      () => updateProjectBasics(basics),
      // Only a field that the shared product does not have.
      () => updateProjectBasics({ ...basics, techStack: ["go"] }),
      () => setProjectAuthor({ tenantSlug: tenant.slug, projectId: ctx.project.id, userId: owner.id }),
    ];
    for (const edit of edits) {
      const seen = await read();
      expect((await runAs(owner, edit))?.serverError).toBeUndefined();
      expect((await approve(seen))?.serverError).toContain("after you opened the page");
    }
    expect((await approve(await read()))?.serverError).toBeUndefined();
  });
});

/** The moment the moderation page sends back for the project's own fields. */
async function staffSees(projectId: string) {
  const { updatedAt } = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  return { updatedAt };
}

describe("price history has one row for a save", () => {
  it("that changes two things about being on sale at once", async () => {
    const { tenant, owner } = await createTenant();
    const { course, price } = await createCourse(tenant.id, { visibility: "PRIVATE" });
    const settings = {
      tenantSlug: tenant.slug,
      courseId: course.id,
      title: "A course with a name",
      level: "BEGINNER" as const,
      tags: [],
      outcomes: [],
      prerequisites: [],
      language: "en",
      liveEnabled: true,
      certificateEnabled: true,
    };
    const history = async () =>
      (
        await db.pricePeriod.findMany({ where: { priceId: price.id }, orderBy: { startedAt: "asc" } })
      ).map((p) => p.onSale);
    actAs(owner);
    const save = async (visibility: "MARKETPLACE" | "PRIVATE", selfPacedEnabled: boolean) =>
      expect(
        (await updateCourseSettings({ ...settings, visibility, selfPacedEnabled }))?.serverError,
      ).toBeUndefined();
    expect(await history()).toEqual([false]);
    // Listed, but no longer sold by itself: it was never on sale in between.
    await save("MARKETPLACE", false);
    await save("PRIVATE", true);
    expect(await history()).toEqual([false]);
    await save("MARKETPLACE", true);
    expect(await history()).toEqual([false, true]);
  });
});

describe("people who act on one thing at the same moment", () => {
  it("a price, a decision and a checkout all finish", async () => {
    for (let round = 0; round < 3; round++) {
      const { tenant, owner } = await createTenant();
      const { course } = await createCourse(tenant.id);
      const cohort = await createCohort(course);
      const { project } = await createProjectRun({
        organizationId: tenant.id,
        learnerId: (await createUser()).id,
      });
      // Another course of the studio waits for staff.
      const { course: waiting } = await createCourse(tenant.id);
      const { updatedAt } = await db.course.update({
        where: { id: waiting.id },
        data: { status: "IN_REVIEW" },
      });
      const [admin, buyer] = [await createUser({ role: "admin" }), await createUser()];
      actAs(buyer);
      await addToCart({ itemType: "COHORT_SEAT", cohortId: cohort.id });
      await addToCart({ itemType: "COURSE", courseId: course.id });
      const ids = { tenantSlug: tenant.slug, courseId: course.id };
      const results = await Promise.all([
        runAs(owner, () => setCoursePrice({ ...ids, amountRupees: 500 })),
        runAs(owner, () =>
          upsertCohort({
            ...ids,
            cohortId: cohort.id,
            name: cohort.name,
            slug: cohort.slug,
            startsAt: cohort.startsAt,
            seatPriceRupees: 900,
          }),
        ),
        runAs(owner, () =>
          setProjectPrice({ tenantSlug: tenant.slug, projectId: project.id, amountRupees: 100_000 }),
        ),
        runAs(admin, () =>
          reviewCourse({ courseId: waiting.id, decision: "PUBLISHED", seen: { updatedAt, changedAt: null } }),
        ),
        runAs(buyer, () => createCheckout({ billingStateCode: "29" })),
      ]);
      expect(results.map((r) => r?.serverError)).toEqual(Array(results.length).fill(undefined));
    }
  });
});

describe("search", () => {
  it("finds courses and projects by words of the title and the line under it, each on its own page", async () => {
    const { tenant } = await createTenant();
    const organizationId = tenant.id;
    const name = (id: string, title: string, line: string) =>
      db.course.update({ where: { id }, data: { title, subtitle: line } });
    const { course } = await createCourse(organizationId);
    await name(course.id, "Distributed Systems", "Consensus, queues and clocks");
    const { course: hidden } = await createCourse(organizationId, { visibility: "PRIVATE" });
    await name(hidden.id, "Distributed Systems, private", "Consensus");
    const { course: draft } = await createCourse(organizationId, { status: "DRAFT" });
    await name(draft.id, "Distributed Systems, draft", "Consensus");
    const { project } = await createProjectRun({ organizationId, learnerId: (await createUser()).id });
    await db.project.update({
      where: { id: project.id },
      data: { title: "Distributed Cache", summary: "Builds a cache that survives a failing node" },
    });

    const courses = async (q: string) => (await getCourseCatalog({ q })).map((e) => e.card.title);
    const projects = async (q: string) => (await getProjectCatalog({ q })).map((e) => e.card.title);
    // A word of the title, a stem of the line, and a part of a word in the title only.
    for (const q of ["distributed", "queue", "istribut"]) {
      expect(await courses(q), q).toEqual(["Distributed Systems"]);
    }
    for (const q of ["distributed", "survive", "istribut"]) {
      expect(await projects(q), q).toEqual(["Distributed Cache"]);
    }
    expect(await courses("cache")).toEqual([]);
    expect(await projects("consensus")).toEqual([]);
  });
});
