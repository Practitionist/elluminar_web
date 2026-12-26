import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

const tx = vi.hoisted(() => ({
  $queryRaw: vi.fn(),
  user: { findFirst: vi.fn(), deleteMany: vi.fn() },
  cart: { deleteMany: vi.fn() },
  verification: { deleteMany: vi.fn() },
}));
vi.mock("@/lib/db", () => ({
  db: { $transaction: (work: (client: typeof tx) => unknown) => work(tx) },
}));

import { Prisma } from "@/generated/prisma/client";
import {
  DISPOSABLE_RELATIONS,
  KEPT_LISTS,
  KEPT_SINGLES,
  removeUnconfirmedAccount,
} from "@/lib/consent/remove-unconfirmed";

const account = (counts: Record<string, number> = {}, extra = {}) => ({
  email: "asha@example.test",
  mentorProfile: null,
  portfolioProfile: null,
  _count: { orders: 0, ...counts },
  ...extra,
});

beforeEach(() => {
  vi.clearAllMocks();
  tx.user.findFirst.mockResolvedValue(account());
  tx.user.deleteMany.mockResolvedValue({ count: 1 });
});

describe("removeUnconfirmedAccount", () => {
  it("can only ever match an unconfirmed account", async () => {
    await expect(removeUnconfirmedAccount("u1")).resolves.toBe(true);
    const where = { id: "u1", adultConfirmedAt: null, role: "USER", banned: false };
    expect(tx.user.findFirst.mock.calls[0]![0].where).toEqual(where);
    expect(tx.user.deleteMany).toHaveBeenCalledWith({ where });
    expect(JSON.stringify(tx.verification.deleteMany.mock.calls)).toContain(
      "email-verification-otp-asha@example.test",
    );
  });

  it("touches nothing for a confirmed account", async () => {
    tx.user.findFirst.mockResolvedValue(null);
    await expect(removeUnconfirmedAccount("u1")).resolves.toBe(false);
    expect(tx.user.deleteMany).not.toHaveBeenCalled();
    expect(tx.cart.deleteMany).not.toHaveBeenCalled();
  });

  it.each([
    ["an order", account({ orders: 1 })],
    ["a membership", account({ memberships: 1 })],
    ["a mentor profile", account({}, { mentorProfile: { id: "m1" } })],
  ])("keeps an account with %s", async (_label, row) => {
    tx.user.findFirst.mockResolvedValue(row);
    await expect(removeUnconfirmedAccount("u1")).resolves.toBe(false);
    expect(tx.user.deleteMany).not.toHaveBeenCalled();
  });

  it("keeps an account the database refuses to delete", async () => {
    tx.user.deleteMany.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("fk", { code: "P2003", clientVersion: "7" }),
    );
    await expect(removeUnconfirmedAccount("u1")).resolves.toBe(false);
  });

  it("decides about every relation of User", () => {
    const schema = readFileSync("prisma/schema.prisma", "utf8");
    const body = /^model User \{(.*?)^\}/ms.exec(schema)![1]!;
    const models = new Set([...schema.matchAll(/^model (\w+)/gm)].map((m) => m[1]));
    const relations = [...body.matchAll(/^\s+(\w+)\s+(\w+)(\[\]|\?)?/gm)]
      .filter((m) => models.has(m[2]!))
      .map((m) => m[1]!);
    expect(relations.sort()).toEqual(
      [...DISPOSABLE_RELATIONS, ...Object.keys(KEPT_LISTS), ...KEPT_SINGLES].sort(),
    );
  });
});
