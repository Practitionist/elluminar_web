import { expect, it } from "vitest";

import { activateLicense, confirmLicenseValue, createLicense, recordLicensePayment } from "@/actions/license";
import { addProgramItem, bulkEnrollSeats } from "@/actions/program";
import { createFreeTrial } from "@/actions/trial";
import { resolveCourseAccess } from "@/lib/commerce/entitlements";
import { db } from "@/lib/db";
import { redeemFromCreditPool } from "@/lib/enterprise/credit";

import {
  createCourse,
  createLedgerAccount,
  createProjectRun,
  createTenant,
  createUser,
  payableBalance,
  platformShop,
  proformaFor,
} from "./support/fixtures";
import { actAs } from "./support/session";

/**
 * A contract or free trial with a college includes only the platform's own items and the college's: nothing says yet
 * what an outside studio would earn from it (issue #127). A credit pool pays the studio, so it takes any item.
 */

const DAY = 86_400_000;
const window = { startsAt: new Date(Date.now() - DAY), endsAt: new Date(Date.now() + 20 * DAY) };
const REFUSED = "belong to another studio";

async function college() {
  const { tenant, owner } = await createTenant({ type: "COLLEGE" });
  const { tenant: studio } = await createTenant();
  const { course: outside } = await createCourse(studio.id);
  const { course: ours } = await createCourse((await platformShop()).id);
  const { project } = await createProjectRun({
    organizationId: studio.id,
    learnerId: (await createUser()).id,
  });
  const staff = await createUser({ role: "admin" });
  const student = await createUser();
  await db.membership.create({
    data: { organizationId: tenant.id, userId: student.id, role: "ORG_STUDENT" },
  });
  const program = await db.program.create({
    data: { organizationId: tenant.id, title: "Backend", slug: "backend" },
  });
  /** As from before the rule: the application no longer writes it. */
  const licence = (data: { kind: "PROGRAM" | "CATALOG" | "CREDIT_POOL"; status?: "DRAFT" | "ACTIVE" }) =>
    db.license.create({
      data: {
        organizationId: tenant.id,
        seats: data.kind === "CREDIT_POOL" ? 0 : 5,
        ...window,
        ...data,
        programId: data.kind === "PROGRAM" ? program.id : null,
        activatedAt: data.status === "ACTIVE" ? new Date() : null,
      },
    });
  const seatOn = (licenseId: string) =>
    db.licenseSeat.create({
      data: { organizationId: tenant.id, licenseId, userId: student.id, status: "ACTIVATED", activatedAt: new Date() },
    });
  return { tenant, owner, studio, outside, ours, project, staff, student, program, licence, seatOn };
}
type College = Awaited<ReturnType<typeof college>>;

/** A programme that holds one of our courses and what a studio sells. */
const mixedProgramme = (c: College) =>
  db.programItem.createMany({
    data: [
      { itemType: "COURSE" as const, courseId: c.ours.id },
      { itemType: "COURSE" as const, courseId: c.outside.id },
      { itemType: "PROJECT" as const, projectId: c.project.id },
    ].map((item, position) => ({
      ...item,
      position,
      organizationId: c.tenant.id,
      programId: c.program.id,
    })),
  });

it("an outside studio's item is refused wherever a contract or trial is put together", async () => {
  const c = await college();
  const { slug: tenantSlug } = c.tenant;
  const add = (item: { itemType: "COURSE"; courseId: string } | { itemType: "PROJECT"; projectId: string }) => {
    actAs(c.owner);
    return addProgramItem({ tenantSlug, programId: c.program.id, ...item });
  };
  const course = await add({ itemType: "COURSE", courseId: c.outside.id });
  expect(course?.serverError).toContain(REFUSED);
  expect(course?.serverError).toContain(c.outside.title);
  const project = await add({ itemType: "PROJECT", projectId: c.project.id });
  expect(project?.serverError).toContain(REFUSED);
  expect((await add({ itemType: "COURSE", courseId: c.ours.id }))?.serverError).toBeUndefined();
  expect(await db.programItem.count()).toBe(1);

  const ask = (catalogCourseIds: string[]) => {
    actAs(c.owner);
    return createLicense({ tenantSlug, kind: "CATALOG", seats: 5, ...window, catalogCourseIds });
  };
  expect((await ask([c.ours.id, c.outside.id]))?.serverError).toContain(REFUSED);
  const chosen = { organizationId: c.tenant.id, kind: "CATALOG" as const, seats: 1, endsAt: window.endsAt };
  actAs(c.staff);
  const trial = await createFreeTrial({ ...chosen, courseIds: [c.outside.id] });
  expect(trial?.serverError).toContain(REFUSED);

  await mixedProgramme(c);
  const forProgramme = { kind: "PROGRAM" as const, programId: c.program.id, seats: 5 };
  actAs(c.owner);
  const contract = await createLicense({ tenantSlug, ...window, ...forProgramme });
  expect(contract?.serverError).toContain(REFUSED);
  expect(await db.license.count()).toBe(0);
  expect((await ask([c.ours.id]))?.serverError).toBeUndefined();
  expect((await ask([]))?.serverError).toBeUndefined();
});

it("staff can neither confirm nor start a contract that names one, by payment or early", async () => {
  const c = await college();
  await mixedProgramme(c);
  const { id: licenseId } = await c.licence({ kind: "PROGRAM", status: "DRAFT" });
  actAs(c.staff);
  const confirmed = await confirmLicenseValue({ licenseId, valueRupees: 1000 });
  expect(confirmed?.serverError).toContain(REFUSED);

  await proformaFor(licenseId);
  actAs(c.staff);
  const early = await activateLicense({ licenseId, reason: "Agreed pilot, invoice to follow." });
  expect(early?.serverError).toContain(REFUSED);
  const pay = () => recordLicensePayment({ licenseId, amountRupees: 1000, reference: "UTR-1" });
  expect((await pay())?.serverError).toContain(REFUSED);
  expect(await db.payment.count()).toBe(0);
  expect((await db.license.findUniqueOrThrow({ where: { id: licenseId } })).status).toBe("DRAFT");

  // Once the items are put right, the same payment starts it.
  await db.programItem.deleteMany({ where: { OR: [{ courseId: c.outside.id }, { projectId: c.project.id }] } });
  expect((await pay())?.data?.activated).toBe(true);
});

it("a contract from before the rule opens our items and not the studio's", async () => {
  const c = await college();
  await mixedProgramme(c);
  const group = await db.programGroup.create({
    data: { organizationId: c.tenant.id, programId: c.program.id, name: "Group 1", status: "OPEN" },
  });
  const seat = await c.seatOn((await c.licence({ kind: "PROGRAM", status: "ACTIVE" })).id);
  actAs(c.owner);
  const enrolled = await bulkEnrollSeats({
    tenantSlug: c.tenant.slug,
    programGroupId: group.id,
    seatIds: [seat.id],
  });
  expect(enrolled?.data).toEqual({
    enrolled: 1,
    comingSoon: [c.outside.title, c.project.title],
    runsUsedUp: [],
  });
  const opens = async (courseId: string) => (await resolveCourseAccess(c.student.id, courseId)).access;
  expect([await opens(c.ours.id), await opens(c.outside.id)]).toEqual([true, false]);
  expect(await db.projectRun.count({ where: { userId: c.student.id } })).toBe(0);
});

it("the whole catalogue and a list of courses open only what is ours", async () => {
  const c = await college();
  const opens = async (courseId: string) => (await resolveCourseAccess(c.student.id, courseId)).access;
  const license = await c.licence({ kind: "CATALOG", status: "ACTIVE" });
  await c.seatOn(license.id);
  await db.licenseScopeItem.createMany({
    data: [c.ours, c.outside].map((course) => ({
      organizationId: c.tenant.id,
      licenseId: license.id,
      courseId: course.id,
    })),
  });
  expect(await opens(c.outside.id)).toBe(false);
  await db.licenseScopeItem.deleteMany();
  await db.license.update({ where: { id: license.id }, data: { scopeAll: true } });
  expect([await opens(c.outside.id), await opens(c.ours.id)]).toEqual([false, true]);
});

it("a credit pool still opens the studio's course and pays the studio", async () => {
  const c = await college();
  const account = await createLedgerAccount("EARNINGS_PAYABLE", { organizationId: c.studio.id });
  const pool = await c.licence({ kind: "CREDIT_POOL", status: "ACTIVE" });
  await db.license.update({ where: { id: pool.id }, data: { creditAllowanceMinor: 1_000_000n } });
  const redeem = (courseId: string) =>
    redeemFromCreditPool({ licenseId: pool.id, userId: c.student.id, itemType: "COURSE", courseId });
  await redeem(c.outside.id);
  expect((await resolveCourseAccess(c.student.id, c.outside.id)).access).toBe(true);
  expect(await payableBalance(account.id)).toBeGreaterThan(0n);
});
