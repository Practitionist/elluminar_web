import { describe, expect, it } from "vitest";

import { savePurchaseOrder } from "@/actions/billing";
import { recordLicensePayment } from "@/actions/license";
import { bulkEnrollSeats } from "@/actions/program";
import { issueContractProforma } from "@/actions/proforma";
import { importRoster } from "@/actions/roster";
import { createFreeTrial, moveStudentsToContract, saveTrialLimits } from "@/actions/trial";
import AdminLicensesPage from "@/app/(admin)/admin/licenses/page";
import AdminContractPage from "@/app/(admin)/admin/licenses/[licenseId]/page";
import OverviewPage from "@/app/(org)/org/[tenantSlug]/page";
import LicensePage from "@/app/(org)/org/[tenantSlug]/licenses/[licenseId]/page";
import { db } from "@/lib/db";
import { remindAboutTrialEnds } from "@/lib/enterprise/trials";
import { runDailyMaintenance } from "@/lib/maintenance";

import { renderPage, textOf } from "../support/render";
import { createCourse, createProjectRun, createTenant, createUser } from "./support/fixtures";
import { actAs } from "./support/session";

/** A free trial from the day staff give it to its end, or to the contract that follows it. */

const DAY = 86_400_000;
const inDays = (days: number) => new Date(Date.now() + days * DAY);

/** A college with a programme of one course and one mentored project, and a group for it. */
async function college() {
  const { tenant, owner } = await createTenant({ type: "UNIVERSITY" });
  const staff = await createUser({ role: "admin" });
  const studio = await createTenant();
  const { course } = await createCourse(studio.tenant.id);
  const { project } = await createProjectRun({
    organizationId: studio.tenant.id,
    learnerId: (await createUser()).id,
  });
  const program = await db.program.create({
    data: {
      organizationId: tenant.id,
      title: "Backend",
      slug: "backend",
      items: {
        create: [
          { position: 0, itemType: "COURSE", courseId: course.id },
          { position: 1, itemType: "PROJECT", projectId: project.id },
        ],
      },
    },
  });
  const group = await db.programCohort.create({
    data: { organizationId: tenant.id, programId: program.id, name: "Group 1", status: "OPEN" },
  });
  actAs(staff);
  const give = (more: Record<string, unknown> = {}) =>
    createFreeTrial({
      organizationId: tenant.id,
      kind: "PROGRAM",
      programId: program.id,
      seats: 3,
      endsAt: inDays(20),
      ...more,
    });
  return { tenant, owner, staff, course, project, program, group, give, slug: tenant.slug };
}

/** The same with a running trial and one student in the group. */
async function onTrial() {
  const c = await college();
  const trialId = (await c.give())!.data!.licenseId;
  const student = await createUser();
  await db.membership.create({
    data: { organizationId: c.tenant.id, userId: student.id, role: "MEMBER" },
  });
  actAs(c.owner);
  const imported = await importRoster({
    tenantSlug: c.slug,
    licenseId: trialId,
    csv: student.email,
    allAdults: true,
  });
  expect(imported?.data?.invited).toBe(1);
  const seat = await db.licenseSeat.findFirstOrThrow({ where: { licenseId: trialId } });
  const enrolled = await bulkEnrollSeats({
    tenantSlug: c.slug,
    programCohortId: c.group.id,
    seatIds: [seat.id],
  });
  expect(enrolled?.data?.enrolled).toBe(1);
  const run = () => db.projectInstance.findFirstOrThrow({ where: { userId: student.id } });
  return { ...c, trialId, student, run };
}

describe("giving a free trial", () => {
  it("starts at once, within the limits, one at a time, by staff only", async () => {
    const { give, owner, staff, tenant } = await college();
    expect((await give({ seats: 31 }))?.serverError).toContain("at most 30 students");
    expect((await give({ endsAt: inDays(70) }))?.serverError).toContain("at most 60 days");
    actAs(owner);
    expect((await give())?.serverError).toBe("Admin access required.");

    actAs(staff);
    const both = await Promise.all([give(), give()]);
    expect(both.filter((r) => r?.data)).toHaveLength(1);
    expect(both.find((r) => r?.serverError)?.serverError).toContain("already has a free trial");
    expect(
      await db.orgLicense.findFirstOrThrow({ where: { organizationId: tenant.id } }),
    ).toMatchObject({
      basis: "TRIAL",
      status: "ACTIVE",
      confirmedValueMinor: null,
    });

    await saveTrialLimits({ trialMaxStudents: 2, trialMaxDays: 10 });
    const other = await college();
    expect((await other.give())?.serverError).toContain("at most 2 students");
  });

  it("another organisation's program is refused, by the database too", async () => {
    const { give, tenant } = await college();
    const other = await college();
    actAs(other.staff);
    expect((await give({ programId: other.program.id }))?.serverError).toContain("not found");
    await expect(
      db.orgLicense.create({
        data: {
          organizationId: tenant.id,
          kind: "PROGRAM",
          programId: other.program.id,
          seats: 1,
          startsAt: new Date(),
          endsAt: inDays(1),
        },
      }),
    ).rejects.toThrow();
  });

  it("no licence has what its kind or basis does not use", async () => {
    const { tenant, program } = await college();
    const base = {
      organizationId: tenant.id,
      kind: "CATALOG" as const,
      seats: 1,
      startsAt: new Date(),
      endsAt: inDays(1),
    };
    const trial = { ...base, basis: "TRIAL" as const };
    for (const [bad, rule] of [
      [{ ...trial, confirmedValueMinor: 1n }, /org_licenses_trial_is_free/],
      [{ ...trial, kind: "CREDIT_POOL" as const }, /org_licenses_trial_is_free/],
      [{ ...base, programId: program.id }, /org_licenses_shape_matches_kind/],
      [{ ...base, kind: "PROGRAM" as const }, /org_licenses_shape_matches_kind/],
      [
        { ...base, kind: "CREDIT_POOL" as const, scopeAll: true },
        /org_licenses_shape_matches_kind/,
      ],
      [{ ...base, creditAllowanceMinor: 1n }, /org_licenses_shape_matches_kind/],
      [{ ...base, status: "ACTIVE" as const }, /org_licenses_active_has_time/],
    ] as const) {
      await expect(db.orgLicense.create({ data: bad })).rejects.toThrow(rule);
    }
  });
});

describe("a running trial", () => {
  it("opens the courses and mentored projects, and nothing can be billed for it", async () => {
    const { trialId, run, staff, slug } = await onTrial();
    expect(await run()).toMatchObject({ orgLicenseId: trialId, status: "PENDING_KICKOFF" });
    actAs(staff);
    for (const refused of [
      await recordLicensePayment({
        licenseId: trialId,
        amountRupees: 1,
        reference: "UTR-1",
        acceptExcess: true,
      }),
      await issueContractProforma({ licenseId: trialId, dueAt: inDays(5), replacesId: null }),
      await savePurchaseOrder({ tenantSlug: slug, licenseId: trialId, purchaseOrderRef: "PO" }),
    ]) {
      expect(refused?.serverError).toBeTruthy();
    }
    expect(await db.invoice.count()).toBe(0);
    expect(await db.proforma.count()).toBe(0);
    expect(await db.ledgerTransaction.count()).toBe(0);
  });

  it("is shown apart from contracts", async () => {
    const { trialId, owner, staff, slug, tenant } = await onTrial();
    actAs(staff);
    const list = textOf(await renderPage(AdminLicensesPage()));
    expect(list).toContain("No contracts yet.");
    expect(list).toContain("free trial until");
    const page = textOf(
      await renderPage(AdminContractPage({ params: Promise.resolve({ licenseId: trialId }) })),
    );
    expect(page).toContain("When they buy");
    expect(page).not.toMatch(/Record payment|Proforma invoices/);
    actAs(owner);
    const overview = textOf(
      await renderPage(OverviewPage({ params: Promise.resolve({ tenantSlug: slug }) })),
    );
    expect(overview).toMatch(/Free trial seats 1 \/ 3|1 \/ 3 Free trial seats/);
    expect(overview).toContain("0 / 0");
    const theirs = textOf(
      await renderPage(
        LicensePage({ params: Promise.resolve({ tenantSlug: slug, licenseId: trialId }) }),
      ),
    );
    expect(theirs).toContain("This free trial costs nothing");
    expect(theirs).not.toContain("Proforma");
    expect(tenant.id).toBeTruthy();
  });

  it("tells the students and the college before it ends, once a week before and once the day before", async () => {
    const { student, owner } = await onTrial();
    const titles = async (user: { id: string }) =>
      (await db.notification.findMany({ where: { userId: user.id, title: { contains: "trial" } } }))
        .map((n) => n.title.replace(/of .* ends/, "ends"))
        .sort();
    await remindAboutTrialEnds(inDays(10));
    expect(await titles(student)).toEqual([]);
    for (const day of [14, 15, 16, 19, 19]) await remindAboutTrialEnds(inDays(day));
    expect(await titles(student)).toEqual([
      "Your free trial ends soon",
      "Your free trial ends tomorrow",
    ]);
    expect(await titles(owner)).toEqual([
      "The free trial ends soon",
      "The free trial ends tomorrow",
    ]);
  });

  it("ends as every licence does: unfinished projects are withdrawn, finished ones stay", async () => {
    const { trialId, run } = await onTrial();
    const passed = await db.projectInstance.findFirstOrThrow({ where: { orgLicenseId: null } });
    await db.projectInstance.update({ where: { id: passed.id }, data: { status: "PASSED" } });
    await runDailyMaintenance(inDays(21));
    expect((await db.orgLicense.findUniqueOrThrow({ where: { id: trialId } })).status).toBe(
      "EXPIRED",
    );
    expect((await run()).status).toBe("WITHDRAWN");
    expect((await db.projectInstance.findUniqueOrThrow({ where: { id: passed.id } })).status).toBe(
      "PASSED",
    );
  });
});

/** A running contract for the trial's program that ends after it. */
const contractFor = (c: { tenant: { id: string }; program: { id: string } }) =>
  db.orgLicense.create({
    data: {
      organizationId: c.tenant.id,
      kind: "PROGRAM",
      programId: c.program.id,
      seats: 5,
      startsAt: inDays(-1),
      endsAt: inDays(90),
      status: "ACTIVE",
      activatedAt: new Date(),
    },
  });

describe("when they buy", () => {
  it("the students move to the new contract with their group and unfinished project", async () => {
    const { trialId, student, staff, tenant, program, run } = await onTrial();
    const before = await run();
    const contract = await db.orgLicense.create({
      data: {
        organizationId: tenant.id,
        kind: "PROGRAM",
        programId: program.id,
        seats: 5,
        startsAt: inDays(-1),
        endsAt: inDays(90),
        status: "DRAFT",
      },
    });
    actAs(staff);
    const move = () => moveStudentsToContract({ trialId, licenseId: contract.id });
    expect((await move())?.serverError).toContain("Pick a running contract");
    await db.orgLicense.update({
      where: { id: contract.id },
      data: { status: "ACTIVE", activatedAt: new Date() },
    });
    expect((await move())?.data).toMatchObject({ moved: 1, notMoved: 0 });
    expect((await move())?.data).toMatchObject({ moved: 0, alreadyThere: 1 });

    await runDailyMaintenance(inDays(21));
    expect((await db.orgLicense.findUniqueOrThrow({ where: { id: trialId } })).status).toBe(
      "EXPIRED",
    );
    expect(await run()).toMatchObject({
      id: before.id,
      orgLicenseId: contract.id,
      status: before.status,
    });
    expect(
      await db.enrollmentGrant.count({
        where: { enrollment: { userId: student.id }, orgLicenseId: contract.id, revokedAt: null },
      }),
    ).toBe(1);
  });

  it("one who sits in another group already is named, and the others move", async () => {
    const c = await onTrial();
    const contract = await contractFor(c);
    const other = await createUser();
    await db.membership.create({
      data: { organizationId: c.tenant.id, userId: other.id, role: "MEMBER" },
    });
    const seat = (licenseId: string) =>
      db.licenseSeat.create({
        data: {
          organizationId: c.tenant.id,
          licenseId,
          userId: other.id,
          inviteEmail: other.email,
          status: "ACTIVATED",
          activatedAt: new Date(),
        },
      });
    const trialSeat = await seat(c.trialId);
    const paidSeat = await seat(contract.id);
    const second = await db.programCohort.create({
      data: {
        organizationId: c.tenant.id,
        programId: c.program.id,
        name: "Group 2",
        status: "OPEN",
      },
    });
    actAs(c.owner);
    for (const [programCohortId, seatId] of [
      [c.group.id, trialSeat.id],
      [second.id, paidSeat.id],
    ] as const) {
      const result = await bulkEnrollSeats({
        tenantSlug: c.slug,
        programCohortId,
        seatIds: [seatId],
      });
      expect(result?.data?.enrolled).toBe(1);
    }

    actAs(c.staff);
    const moved = await moveStudentsToContract({ trialId: c.trialId, licenseId: contract.id });
    expect(moved?.data).toMatchObject({
      moved: 1,
      inAnotherGroup: [`${other.name} (${other.email})`],
    });
    expect((await c.run()).orgLicenseId).toBe(contract.id);
  });

  it("whoever moved is not told that the trial ends", async () => {
    const c = await onTrial();
    const contract = await contractFor(c);
    actAs(c.staff);
    await moveStudentsToContract({ trialId: c.trialId, licenseId: contract.id });
    await remindAboutTrialEnds(inDays(15));
    const told = (user: { id: string }) =>
      db.notification.count({ where: { userId: user.id, title: { contains: "trial" } } });
    expect(await told(c.student)).toBe(0);
    expect(await told(c.owner)).toBe(1);
  });
});
