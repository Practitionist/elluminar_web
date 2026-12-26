import { describe, expect, it } from "vitest";

import { db } from "@/lib/db";
import { isUniqueViolationOn } from "@/lib/prisma-error";

import { databaseMessage } from "./support/database-error";
import { createCourse, createLedgerAccount, createTenant, createUser } from "./support/fixtures";

describe("database posture", () => {
  it("every table in the public schema has row-level security enabled", async () => {
    // Supabase exposes `public` through an auto-generated Data API. RLS with no policies keeps that API
    // from reading or writing anything (the application connects as the table owner and is unaffected).
    const open = await db.$queryRaw<Array<{ relname: string }>>`
      SELECT c.relname FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity
        AND c.relname <> '_prisma_migrations'
    `;
    expect(open.map((r) => r.relname)).toEqual([]);
  });

  it("the API roles hold no privileges on public tables or functions, where those roles exist", async () => {
    // CI creates the Supabase roles before migrating (.github/workflows/ci.yml); plain Postgres has none.
    const roles = await db.$queryRaw<Array<{ rolname: string }>>`
      SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role')
    `;
    if (roles.length === 0) return;
    const grants = await db.$queryRaw<Array<{ grantee: string; table_name: string }>>`
      SELECT grantee, table_name FROM information_schema.role_table_grants
      WHERE table_schema = 'public' AND grantee IN ('anon', 'authenticated', 'service_role')
    `;
    expect(grants).toEqual([]);
    const sequences = await db.$queryRaw<Array<{ grantee: string; object_name: string }>>`
      SELECT grantee, object_name FROM information_schema.usage_privileges
      WHERE object_schema = 'public' AND object_type = 'SEQUENCE'
        AND grantee IN ('anon', 'authenticated', 'service_role')
    `;
    expect(sequences).toEqual([]);
    // has_function_privilege counts grants to PUBLIC, which every role inherits.
    const executable = await db.$queryRaw<Array<{ role: string; proname: string }>>`
      SELECT r.rolname AS role, p.proname FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      CROSS JOIN pg_roles r
      WHERE n.nspname = 'public' AND r.rolname IN ('anon', 'authenticated', 'service_role')
        AND has_function_privilege(r.oid, p.oid, 'EXECUTE')
    `;
    expect(executable).toEqual([]);
  });

  it("every function in the public schema pins its search_path", async () => {
    const unpinned = await db.$queryRaw<Array<{ proname: string }>>`
      SELECT p.proname FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
        AND NOT EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c LIKE 'search_path=%')
    `;
    expect(unpinned).toEqual([]);
  });

  it("invoice series exist without the seed", async () => {
    const series = await db.invoiceSeries.findMany({ select: { series: true } });
    expect(series.map((s) => s.series).sort()).toEqual(["CN", "INV"]);
  });

  it("a provider order can back only one payment row", async () => {
    const user = await createUser();
    const order = await db.order.create({
      data: { userId: user.id, billingName: user.name, billingEmail: user.email },
    });
    const data = {
      orderId: order.id,
      provider: "RAZORPAY" as const,
      providerOrderRef: "order_dup",
      amountMinor: 100n,
    };
    await db.payment.create({ data });
    await expect(db.payment.create({ data })).rejects.toThrow();
  });

  it("a real unique violation is recognised by its Prisma field names", async () => {
    // Callers pass Prisma names (providerPaymentRef); Postgres reports mapped ones (provider_payment_ref).
    const user = await createUser();
    const order = await db.order.create({
      data: { userId: user.id, billingName: user.name, billingEmail: user.email },
    });
    const data = {
      orderId: order.id,
      provider: "RAZORPAY" as const,
      providerOrderRef: "order_ref",
      providerPaymentRef: "pay_dup",
      amountMinor: 100n,
    };
    await db.payment.create({ data });
    const err = await db.payment
      .create({ data: { ...data, providerOrderRef: "order_ref_2" } })
      .catch((e: unknown) => e);
    expect(isUniqueViolationOn(err, "providerPaymentRef")).toBe(true);
    expect(isUniqueViolationOn(err, "providerOrderRef")).toBe(false);
  });
});

describe("double-entry ledger", () => {
  async function accounts() {
    return {
      clearing: await createLedgerAccount("GATEWAY_CLEARING"),
      revenue: await createLedgerAccount("PLATFORM_REVENUE"),
    };
  }

  it("accepts a balanced transaction", async () => {
    const { clearing, revenue } = await accounts();
    const txn = await db.ledgerTransaction.create({
      data: {
        kind: "ADJUSTMENT",
        idempotencyKey: "test:balanced",
        entries: {
          create: [
            { accountId: clearing.id, direction: "DEBIT", amountMinor: 500n },
            { accountId: revenue.id, direction: "CREDIT", amountMinor: 500n },
          ],
        },
      },
    });
    expect(await db.ledgerEntry.count({ where: { transactionId: txn.id } })).toBe(2);
  });

  it("rejects an unbalanced transaction at commit", async () => {
    const { clearing, revenue } = await accounts();
    await expect(
      db.ledgerTransaction.create({
        data: {
          kind: "ADJUSTMENT",
          idempotencyKey: "test:unbalanced",
          entries: {
            create: [
              { accountId: clearing.id, direction: "DEBIT", amountMinor: 500n },
              { accountId: revenue.id, direction: "CREDIT", amountMinor: 400n },
            ],
          },
        },
      }),
    ).rejects.toThrow(/unbalanced/);
    expect(await db.ledgerTransaction.count()).toBe(0);
  });

  it("rejects a transaction with fewer than two entries", async () => {
    const { clearing } = await accounts();
    await expect(
      db.ledgerTransaction.create({ data: { kind: "ADJUSTMENT", idempotencyKey: "test:empty" } }),
    ).rejects.toThrow(/at least 2 are required/);
    await expect(
      db.ledgerTransaction.create({
        data: {
          kind: "ADJUSTMENT",
          idempotencyKey: "test:single",
          entries: { create: [{ accountId: clearing.id, direction: "DEBIT", amountMinor: 1n }] },
        },
      }),
    ).rejects.toThrow(/at least 2 are required/);
  });

  it("rejects a late entry added to an already-committed transaction", async () => {
    const { clearing, revenue } = await accounts();
    const txn = await db.ledgerTransaction.create({
      data: {
        kind: "ADJUSTMENT",
        idempotencyKey: "test:late",
        entries: {
          create: [
            { accountId: clearing.id, direction: "DEBIT", amountMinor: 500n },
            { accountId: revenue.id, direction: "CREDIT", amountMinor: 500n },
          ],
        },
      },
    });
    await expect(
      db.ledgerEntry.create({
        data: {
          transactionId: txn.id,
          accountId: revenue.id,
          direction: "CREDIT",
          amountMinor: 1n,
        },
      }),
    ).rejects.toSatisfy((err) =>
      /not open in this database transaction/.test(databaseMessage(err)),
    );
    expect(await db.ledgerEntry.count({ where: { transactionId: txn.id } })).toBe(2);
  });

  it("a transaction's idempotency key can be used once", async () => {
    const { clearing, revenue } = await accounts();
    const data = {
      kind: "ADJUSTMENT" as const,
      idempotencyKey: "test:once",
      entries: {
        create: [
          { accountId: clearing.id, direction: "DEBIT" as const, amountMinor: 5n },
          { accountId: revenue.id, direction: "CREDIT" as const, amountMinor: 5n },
        ],
      },
    };
    await db.ledgerTransaction.create({ data });
    await expect(db.ledgerTransaction.create({ data })).rejects.toThrow();
  });

  it("ledger and audit rows reject UPDATE and DELETE", async () => {
    const { clearing, revenue } = await accounts();
    const txn = await db.ledgerTransaction.create({
      data: {
        kind: "ADJUSTMENT",
        idempotencyKey: "test:immutable",
        entries: {
          create: [
            { accountId: clearing.id, direction: "DEBIT", amountMinor: 5n },
            { accountId: revenue.id, direction: "CREDIT", amountMinor: 5n },
          ],
        },
      },
    });
    const audit = await db.auditLog.create({
      data: {
        actorKind: "SYSTEM",
        action: "test.touch",
        entityType: "Test",
        entityId: txn.id,
        changes: { create: [{ field: "x", before: "1", after: "2" }] },
      },
    });

    const statements = [
      `UPDATE "ledger_transactions" SET "memo" = 'x' WHERE "id" = '${txn.id}'`,
      `DELETE FROM "ledger_transactions" WHERE "id" = '${txn.id}'`,
      `UPDATE "ledger_entries" SET "amount_minor" = 6 WHERE "transaction_id" = '${txn.id}'`,
      `DELETE FROM "ledger_entries" WHERE "transaction_id" = '${txn.id}'`,
      `UPDATE "audit_logs" SET "action" = 'x' WHERE "id" = '${audit.id}'`,
      `DELETE FROM "audit_logs" WHERE "id" = '${audit.id}'`,
      `UPDATE "audit_log_changes" SET "after" = 'x' WHERE "audit_log_id" = '${audit.id}'`,
      `DELETE FROM "audit_log_changes" WHERE "audit_log_id" = '${audit.id}'`,
    ];
    for (const sql of statements) {
      await expect(db.$executeRawUnsafe(sql), sql).rejects.toThrow(/append-only/);
    }
    expect(await db.ledgerEntry.count({ where: { transactionId: txn.id } })).toBe(2);
    expect(await db.auditLogChange.count({ where: { auditLogId: audit.id } })).toBe(1);
  });
});

describe("tenant isolation and uniqueness", () => {
  it("a course section cannot point at another organization's course", async () => {
    const a = await createTenant();
    const b = await createTenant();
    const { course } = await createCourse(a.tenant.id);

    await expect(
      db.courseSection.create({
        data: { organizationId: b.tenant.id, courseId: course.id, title: "Smuggled", position: 9 },
      }),
    ).rejects.toThrow();
    expect(await db.courseSection.count({ where: { organizationId: b.tenant.id } })).toBe(0);
  });

  it("one enrollment per user, course and cohort, with no cohort counted as a value", async () => {
    const { tenant } = await createTenant();
    const learner = await createUser();
    const { course } = await createCourse(tenant.id);
    const data = {
      organizationId: tenant.id,
      userId: learner.id,
      courseId: course.id,
      source: "FREE" as const,
    };

    await db.enrollment.create({ data });
    await expect(db.enrollment.create({ data })).rejects.toThrow();

    const cohort = await db.cohort.create({
      data: {
        organizationId: tenant.id,
        courseId: course.id,
        name: "C1",
        slug: "c1",
        startsAt: new Date(),
      },
    });
    await expect(
      db.enrollment.create({ data: { ...data, cohortId: cohort.id } }),
    ).resolves.toBeTruthy();
    await expect(
      db.enrollment.create({ data: { ...data, cohortId: cohort.id } }),
    ).rejects.toThrow();
  });

  it("user emails are unique case-insensitively", async () => {
    await db.user.create({ data: { name: "A", email: "Mixed.Case@example.test" } });
    await expect(
      db.user.create({ data: { name: "B", email: "mixed.case@EXAMPLE.test" } }),
    ).rejects.toThrow();
  });

  it("an organization has one pending invitation per email, ignoring case", async () => {
    const { tenant, owner } = await createTenant();
    const base = {
      organizationId: tenant.id,
      inviterId: owner.id,
      expiresAt: new Date(Date.now() + 86_400_000),
    };
    const first = await db.invitation.create({
      data: { ...base, email: "Invitee@example.test", tokenHash: "hash-1" },
    });
    await expect(
      db.invitation.create({
        data: { ...base, email: "invitee@EXAMPLE.test", tokenHash: "hash-2" },
      }),
    ).rejects.toThrow();

    // Once the first is no longer pending, the same address can be invited again.
    await db.invitation.update({ where: { id: first.id }, data: { status: "CANCELLED" } });
    await expect(
      db.invitation.create({
        data: { ...base, email: "invitee@example.test", tokenHash: "hash-3" },
      }),
    ).resolves.toBeTruthy();
  });

  it("a project run has at most one terminal verdict per review kind", async () => {
    const { tenant } = await createTenant();
    const learner = await createUser();
    const rubric = await db.rubric.create({ data: { organizationId: tenant.id, name: "R" } });
    const project = await db.project.create({
      data: {
        organizationId: tenant.id,
        title: "P",
        slug: "p",
        tier: "CAPSTONE",
        summary: "s",
        brief: "b",
        durationWeeksMin: 1,
        durationWeeksMax: 2,
        mentorMinutesBudget: 60,
        rubricId: rubric.id,
      },
    });
    const instance = await db.projectInstance.create({
      data: {
        organizationId: tenant.id,
        projectId: project.id,
        userId: learner.id,
        source: "ADMIN_GRANT",
      },
    });
    const review = (decision: "PASS" | "FAIL" | "CHANGES_REQUESTED") =>
      db.projectReview.create({
        data: {
          projectInstanceId: instance.id,
          kind: "MENTOR_FINAL",
          status: "COMPLETED",
          decision,
        },
      });

    // Changes-requested rounds may repeat; the verdict may not.
    await review("CHANGES_REQUESTED");
    await review("CHANGES_REQUESTED");
    await review("PASS");
    await expect(review("PASS")).rejects.toThrow();
    await expect(review("FAIL")).rejects.toThrow();
  });
});

describe("commercial invariants", () => {
  it("a target has at most one active price per currency, region, interval and mentor level", async () => {
    const { tenant } = await createTenant();
    const { course, price } = await createCourse(tenant.id);
    const data = {
      itemType: "COURSE" as const,
      courseId: course.id,
      currency: "INR",
      amountMinor: 1n,
    };

    // NULL region, interval and mentor level count as values.
    await expect(db.price.create({ data })).rejects.toThrow();
    await expect(db.price.create({ data: { ...data, active: false } })).resolves.toBeTruthy();
    await expect(db.price.create({ data: { ...data, region: "EU" } })).resolves.toBeTruthy();

    // Retiring the active price makes room for a new one.
    await db.price.update({ where: { id: price.id }, data: { active: false } });
    await expect(db.price.create({ data })).resolves.toBeTruthy();
  });

  it("a user has at most one live subscription", async () => {
    const user = await createUser();
    const plan = await db.subscriptionPlan.create({ data: { code: "test-plan", name: "Test" } });
    const base = { userId: user.id, planId: plan.id };

    await db.subscription.create({ data: { ...base, status: "ACTIVE" } });
    const second = await db.subscription
      .create({ data: { ...base, status: "TRIALING" } })
      .catch((e: unknown) => e);
    expect(isUniqueViolationOn(second, "userId")).toBe(true);
    for (const status of ["PAST_DUE", "PAUSED"] as const) {
      await expect(db.subscription.create({ data: { ...base, status } })).rejects.toThrow();
    }
    // Ended and unpaid subscriptions do not count.
    for (const status of ["CANCELLED", "EXPIRED", "INCOMPLETE", "INCOMPLETE"] as const) {
      await expect(db.subscription.create({ data: { ...base, status } })).resolves.toBeTruthy();
    }
  });

  it("rates are basis points, quantities positive and currency codes upper-case ISO 4217", async () => {
    const statements = [
      `UPDATE "platform_settings" SET "gst_rate_bps" = 10001`,
      `UPDATE "platform_settings" SET "refund_consumption_cap_bps" = -1`,
      `UPDATE "project_tier_settings" SET "mentor_attributable_bps" = 10001`,
      `INSERT INTO "subscription_plans" ("id", "code", "name", "creator_commission_bps", "updated_at")
         VALUES (gen_random_uuid(), 'bad-bps', 'Bad', 10001, now())`,
      `INSERT INTO "subscription_plans" ("id", "code", "name", "capstone_discount_bps", "updated_at")
         VALUES (gen_random_uuid(), 'bad-bps', 'Bad', -1, now())`,
    ];
    for (const sql of statements) {
      await expect(db.$executeRawUnsafe(sql), sql).rejects.toThrow(/check constraint/);
    }

    const user = await createUser();
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const cart = await db.cart.create({ data: { userId: user.id } });
    await expect(
      db.cartItem.create({
        data: { cartId: cart.id, itemType: "COURSE", courseId: course.id, quantity: 0 },
      }),
    ).rejects.toThrow(/cart_items_quantity_positive/);
    await expect(
      db.order.create({
        data: {
          userId: user.id,
          billingName: user.name,
          billingEmail: user.email,
          currency: "inr",
        },
      }),
    ).rejects.toThrow(/orders_currency_format/);
  });
});
