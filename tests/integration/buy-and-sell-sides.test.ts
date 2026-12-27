import { describe, expect, it } from "vitest";

import { addToCart } from "@/actions/cart";
import { upsertSection } from "@/actions/course";
import { applyAsOrganization } from "@/actions/enterprise-tenant";
import { createLicense } from "@/actions/license";
import { upsertProgram } from "@/actions/program";
import { acceptInvitation, reviewTenant } from "@/actions/tenant";
import { createFreeTrial } from "@/actions/trial";
import AdminTenantsPage from "@/app/(admin)/admin/tenants/page";
import type { Prisma } from "@/generated/prisma/client";
import { createOrgInvitation, OWNED_ORGANIZATION_LIMIT } from "@/lib/auth/organizations";
import { getCourseCatalog } from "@/lib/catalog";
import { mayAgreeToNaming } from "@/lib/content-names";
import { db } from "@/lib/db";
import { getAccessibleSurfaces } from "@/lib/nav/surfaces";

import { renderPage, tableRows } from "../support/render";
import { databaseMessage } from "./support/database-error";
import { createCourse, createTenant, createUser, makePlatform } from "./support/fixtures";
import { replayMigration } from "./support/replay-migration";
import { actAs } from "./support/session";

/** What an organization may do comes from its two sides, each approved by staff, and never from its type (ADR 0028). */

const refused = (rule: string) => (err: unknown) => databaseMessage(err).includes(rule);

/** Labels that say the opposite of the side, so that a check of the type would answer wrongly. */
const sellingCollege = () => createTenant({ type: "COLLEGE", sides: { sellStatus: "APPROVED" } });
const buyingStudio = () => createTenant({ type: "STUDIO", sides: { buyStatus: "APPROVED" } });

describe("the database", () => {
  const set = (id: string, data: Prisma.OrganizationUpdateInput) =>
    db.organization.update({ where: { id }, data });

  it("refuses both sides at once, and none", async () => {
    const both = refused("organizations_one_side_for_now");
    await expect(
      createTenant({ sides: { sellStatus: "APPROVED", buyStatus: "PENDING" } }),
    ).rejects.toSatisfy(both);
    const { tenant } = await createTenant();
    await expect(set(tenant.id, { buyStatus: "PENDING" })).rejects.toSatisfy(both);
    await expect(set(tenant.id, { sellStatus: "NONE" })).rejects.toSatisfy(
      refused("organizations_has_a_side"),
    );
  });

  it("gives a row that names no side the one that goes with its type and status", async () => {
    const sides = async (opts: Parameters<typeof createTenant>[0]) => {
      const { tenant } = await createTenant(opts);
      return [tenant.sellStatus, tenant.buyStatus];
    };
    expect(await sides({ type: "STUDIO", status: "APPROVED" })).toEqual(["APPROVED", "NONE"]);
    expect(await sides({ type: "STUDIO", status: "IN_REVIEW" })).toEqual(["PENDING", "NONE"]);
    expect(await sides({ type: "COMPANY", status: "APPLIED" })).toEqual(["NONE", "PENDING"]);
    expect(await sides({ type: "COLLEGE", status: "CLOSED" })).toEqual(["NONE", "SUSPENDED"]);
    expect(await sides({ type: "COLLEGE", sides: { sellStatus: "PENDING" } })).toEqual([
      "PENDING",
      "NONE",
    ]);
  });

  it("the platform's own organization has to sell, whatever its type says", async () => {
    const { tenant: buyer } = await buyingStudio();
    await expect(set(buyer.id, { isPlatform: true })).rejects.toSatisfy(
      refused("organizations_platform_sells"),
    );
    const { tenant: seller } = await sellingCollege();
    await set(seller.id, { isPlatform: true });
  });
});

describe("each guard asks for the side", () => {
  const wrongSurface = "That isn't available for this kind of organisation.";

  it("the studio opens for a seller and the org portal for a buyer", async () => {
    const seller = await sellingCollege();
    const buyer = await buyingStudio();
    const { course } = await createCourse(seller.tenant.id);
    const section = (tenantSlug: string) =>
      upsertSection({ tenantSlug, courseId: course.id, title: "New" });
    const program = (tenantSlug: string) =>
      upsertProgram({ tenantSlug, title: "Programme", slug: "programme" });

    actAs(seller.owner);
    expect((await section(seller.tenant.slug))?.serverError).toBeUndefined();
    expect((await program(seller.tenant.slug))?.serverError).toBe(wrongSurface);
    actAs(buyer.owner);
    expect((await program(buyer.tenant.slug))?.serverError).toBeUndefined();
    expect((await section(buyer.tenant.slug))?.serverError).toBe(wrongSurface);

    const labels = async (user: { id: string }) =>
      (await getAccessibleSurfaces({ user })).map((s) => s.label);
    expect(await labels(seller.owner)).toEqual(["Learning", "Studio"]);
    expect(await labels(buyer.owner)).toEqual(["Learning", "Org portal"]);
    expect(await mayAgreeToNaming(seller.owner.id)).toBe(true);
    expect(await mayAgreeToNaming(buyer.owner.id)).toBe(false);
  });

  it("only an approved buyer gets a free trial", async () => {
    const { tenant: seller } = await sellingCollege();
    await makePlatform(seller.id);
    const { tenant: buyer } = await buyingStudio();
    const { course } = await createCourse(seller.id);
    actAs(await createUser({ role: "admin" }));
    const trial = (organizationId: string) =>
      createFreeTrial({
        organizationId,
        kind: "CATALOG",
        courseIds: [course.id],
        seats: 1,
        endsAt: new Date(Date.now() + 5 * 86_400_000),
      });
    expect((await trial(seller.id))?.serverError).toContain("Pick an approved");
    expect((await trial(buyer.id))?.serverError).toBeUndefined();
    const { scopeItems } = await db.license.findFirstOrThrow({
      where: { organizationId: buyer.id, basis: "TRIAL" },
      include: { scopeItems: true },
    });
    expect(scopeItems.map((i) => [i.organizationId, i.courseId])).toEqual([[buyer.id, course.id]]);
  });

  it("a buyer asks for a contract of chosen courses", async () => {
    const { tenant: seller } = await sellingCollege();
    await makePlatform(seller.id);
    const { tenant: buyer, owner } = await buyingStudio();
    const { course } = await createCourse(seller.id);
    actAs(owner);
    const asked = await createLicense({
      tenantSlug: buyer.slug,
      kind: "CATALOG",
      seats: 5,
      catalogCourseIds: [course.id],
      startsAt: new Date(),
      endsAt: new Date(Date.now() + 90 * 86_400_000),
    });
    expect(asked?.serverError).toBeUndefined();
    const license = await db.license.findFirstOrThrow({
      where: { organizationId: buyer.id },
      include: { scopeItems: true },
    });
    expect(license).toMatchObject({ status: "DRAFT", scopeAll: false });
    expect(license.scopeItems.map((i) => i.courseId)).toEqual([course.id]);
  });

  it("an invitation shows the notice of a buyer, and leads a seller's team to the studio", async () => {
    const seller = await sellingCollege();
    const buyer = await buyingStudio();
    const answer = async ({ tenant, owner }: typeof seller) => {
      const person = await createUser();
      const invited = await createOrgInvitation({
        organizationId: tenant.id,
        email: person.email,
        role: "ORG_STUDENT",
        inviterId: owner.id,
      });
      if (!invited.ok) throw new Error(invited.reason);
      actAs(person);
      return acceptInvitation({ token: invited.token });
    };
    expect((await answer(seller))?.data?.destination).toBe("/studio");
    expect((await answer(buyer))?.serverError).toContain("has to be read first");
  });
});

describe("staff decide about each side", () => {
  it("a suspended seller sells nothing, and the approval brings it back", async () => {
    const { tenant, owner } = await createTenant();
    const { course, price } = await createCourse(tenant.id);
    const staff = await createUser({ role: "admin" });
    const buyer = await createUser();
    const decide = async (decision: "APPROVED" | "SUSPENDED") => {
      actAs(staff);
      expect(
        (await reviewTenant({ tenantId: tenant.id, side: "sell", decision }))?.serverError,
      ).toBeUndefined();
      return db.organization.findUniqueOrThrow({ where: { id: tenant.id } });
    };
    const listed = async () =>
      (await getCourseCatalog({})).some((c) => c.card.href.endsWith(`/${course.slug}`));

    expect(await decide("SUSPENDED")).toMatchObject({
      sellStatus: "SUSPENDED",
      buyStatus: "NONE",
      status: "SUSPENDED",
      approvedAt: null,
    });
    expect(await listed()).toBe(false);
    actAs(buyer);
    expect((await addToCart({ itemType: "COURSE", courseId: course.id }))?.serverError).toContain(
      "isn't available",
    );
    actAs(owner);
    const write = { tenantSlug: tenant.slug, courseId: course.id, title: "New" };
    expect((await upsertSection(write))?.serverError).toBe("This organisation is suspended.");

    expect(await decide("APPROVED")).toMatchObject({
      sellStatus: "APPROVED",
      status: "APPROVED",
      approvedById: staff.id,
    });
    expect(await listed()).toBe(true);
    // One change of what is on sale per decision, though each writes two columns.
    const periods = await db.pricePeriod.findMany({
      where: { priceId: price.id },
      orderBy: { startedAt: "asc" },
    });
    expect(periods.map((p) => p.onSale)).toEqual([true, false, true]);
    expect(
      await db.auditLogChange.findMany({
        where: { auditLog: { organizationId: tenant.id, action: "tenant.suspended" } },
        orderBy: { field: "asc" },
        select: { field: true, before: true, after: true },
      }),
    ).toEqual([
      { field: "sellStatus", before: "APPROVED", after: "SUSPENDED" },
      { field: "status", before: "APPROVED", after: "SUSPENDED" },
    ]);
  });

  it("a side suspended on its own is enough, and so is the price history", async () => {
    const { tenant, owner } = await createTenant();
    const { course, price } = await createCourse(tenant.id);
    // As it will be when the organization can go on buying.
    await db.organization.update({ where: { id: tenant.id }, data: { sellStatus: "SUSPENDED" } });
    actAs(await createUser());
    expect((await addToCart({ itemType: "COURSE", courseId: course.id }))?.serverError).toContain(
      "isn't available",
    );
    actAs(owner);
    const write = { tenantSlug: tenant.slug, courseId: course.id, title: "New" };
    expect((await upsertSection(write))?.serverError).toBe("This organisation is suspended.");
    expect(
      (await db.pricePeriod.findFirstOrThrow({
        where: { priceId: price.id },
        orderBy: { startedAt: "desc" },
      })).onSale,
    ).toBe(false);
  });

  it("they cannot approve a side the organization does not have, and see both on one page", async () => {
    const { tenant: college } = await createTenant({ type: "COLLEGE" });
    const { tenant: studio } = await createTenant({ status: "APPLIED" });
    actAs(await createUser({ role: "admin" }));
    const result = await reviewTenant({ tenantId: college.id, side: "sell", decision: "APPROVED" });
    expect(result?.serverError).toBe("This organisation doesn't sell.");

    const rows = tableRows(await renderPage(AdminTenantsPage()));
    // Waiting comes first, also when it applied last.
    expect(rows.map((cells) => cells.slice(3))).toEqual([
      ["pending Approve Suspend", "No"],
      ["No", "approved Suspend"],
    ]);
    expect(rows[0]![0]).toContain(studio.displayName);
  });
});

describe("opening an organization of one's own", () => {
  it("works for a member of a college, up to the limit, and starts with one side waiting", async () => {
    const { tenant: college } = await createTenant({ type: "COLLEGE" });
    const student = await createUser();
    await db.membership.create({
      data: { organizationId: college.id, userId: student.id, role: "ORG_STUDENT" },
    });
    actAs(student);
    const apply = (n: number) =>
      applyAsOrganization({ name: `Asha Studio ${n}`, slug: `asha-studio-${n}`, type: "STUDIO" });
    expect((await apply(1))?.data).toEqual({ home: "/studio/asha-studio-1" });
    expect(
      await db.organization.findUniqueOrThrow({ where: { slug: "asha-studio-1" } }),
    ).toMatchObject({ status: "APPLIED", sellStatus: "PENDING", buyStatus: "NONE" });

    for (let n = 2; n <= OWNED_ORGANIZATION_LIMIT; n++) {
      expect((await apply(n))?.serverError).toBeUndefined();
    }
    expect((await apply(OWNED_ORGANIZATION_LIMIT + 1))?.serverError).toContain("maximum number");
  });
});

describe("the migration that gives organizations their sides", () => {
  it("converts every type and status", async () => {
    const statuses = ["APPLIED", "IN_REVIEW", "APPROVED", "SUSPENDED", "CLOSED"];
    const rows = await replayMigration(
      {
        folder: "20270102000000_buy_and_sell_sides",
        until: "-- ─── Part 3",
        before: [
          `CREATE SCHEMA "sides_before"`,
          `SET LOCAL search_path = "sides_before"`,
          `CREATE TABLE "organizations" ("id" text PRIMARY KEY, "type" text NOT NULL, "status" text NOT NULL)`,
        ],
      },
      ["STUDIO", "COMPANY", "COLLEGE"].flatMap((type) =>
        statuses.map(
          (status) => `INSERT INTO "organizations" VALUES ('${type} ${status}', '${type}', '${status}')`,
        ),
      ),
      (sql) =>
        sql<{ id: string; sell: string; buy: string }>(
          `SELECT "id", "sell_status"::text AS "sell", "buy_status"::text AS "buy" FROM "organizations"`,
        ),
    );
    const sides = Object.fromEntries(rows.map(({ id, sell, buy }) => [id, [sell, buy]]));
    const expected = ["PENDING", "PENDING", "APPROVED", "SUSPENDED", "SUSPENDED"];
    for (const [i, status] of statuses.entries()) {
      expect(sides[`STUDIO ${status}`]).toEqual([expected[i], "NONE"]);
      expect(sides[`COMPANY ${status}`]).toEqual(["NONE", expected[i]]);
      expect(sides[`COLLEGE ${status}`]).toEqual(["NONE", expected[i]]);
    }
  });
});
