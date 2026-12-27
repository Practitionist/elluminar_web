import { describe, expect, it, vi } from "vitest";

import { ownedHref, owningOrderId } from "@/lib/commerce/ownership";

const client = (found: { grant?: object; run?: object }) =>
  ({
    enrollmentGrant: { findFirst: vi.fn(async () => found.grant ?? null) },
    projectRun: { findFirst: vi.fn(async () => found.run ?? null) },
  }) as never;
const line = (productType: string) => ({ productType, productId: "p1", cohortId: null });

describe("what a person already has", () => {
  it("leads to the course or to the run, from the order that the checkout refuses by", async () => {
    const course = client({ grant: { orderItem: { orderId: "o1" } } });
    expect(await ownedHref(course, "u1", line("COURSE"))).toBe("/learn/courses/p1");
    expect(await owningOrderId(course, "u1", line("COURSE"))).toBe("o1");
    const project = client({ run: { id: "r1", orderItem: { orderId: "o2" } } });
    expect(await ownedHref(project, "u1", line("PROJECT"))).toBe("/learn/projects/r1");
  });

  it("offers nothing when there is nothing bought, and nothing for a plan", async () => {
    expect(await ownedHref(client({}), "u1", line("COURSE"))).toBeNull();
    expect(await ownedHref(client({ grant: { orderItem: { orderId: "o1" } } }), "u1", line("PLAN"))).toBeNull();
  });
});
