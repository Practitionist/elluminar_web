import { describe, expect, it } from "vitest";

import { ownedOfProduct } from "@/actions/ownership";

import { buy } from "./support/checkout";
import { createCourse, createTenant, createUser } from "./support/fixtures";
import { actAs } from "./support/session";

describe("what a public page offers its owner", () => {
  it("points the buyer to the course, and nobody else", async () => {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id, { priceMinor: 99_900n });
    const buyer = await createUser();
    const other = await createUser();
    await buy(buyer, [course.id]);

    actAs(buyer);
    expect((await ownedOfProduct({ productId: course.id }))?.data).toEqual([
      { cohortId: null, href: `/learn/courses/${course.id}` },
    ]);
    actAs(other);
    expect((await ownedOfProduct({ productId: course.id }))?.data).toEqual([]);
    actAs(null);
    expect((await ownedOfProduct({ productId: course.id }))?.serverError).toBe("You must be signed in.");
  });
});
