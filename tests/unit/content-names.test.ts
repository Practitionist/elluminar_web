import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));

import {
  joinNames,
  mayShowAuthor,
  mayShowInstructor,
  type NamedMember,
} from "@/lib/content-names";
import { setCourseInstructorsSchema } from "@/lib/validation/course";

const member = (
  over: Partial<Omit<NamedMember, "user">> = {},
  user: Partial<NamedMember["user"]> = {},
): NamedMember => ({
  status: "ACTIVE",
  role: "INSTRUCTOR",
  ...over,
  user: { id: "u", name: "Asha", banned: false, erasedAt: null, ...user },
});

describe("whose name a public page may show", () => {
  it.each([
    ["on the team", member(), true, true],
    ["left the studio", member({ status: "REMOVED" }), false, true],
    ["lost the teaching role", member({ role: "MEMBER" }), false, true],
    ["suspended in the studio", member({ status: "SUSPENDED" }), false, false],
    ["banned", member({}, { banned: true }), false, false],
    ["erased", member({}, { erasedAt: new Date() }), false, false],
    ["left, then erased", member({ status: "REMOVED" }, { erasedAt: new Date() }), false, false],
  ])("%s", (_, person, instructor, author) => {
    expect(mayShowInstructor(person)).toBe(instructor);
    expect(mayShowAuthor(person)).toBe(author);
  });

  it("joins names the way people write them", () => {
    expect(joinNames(["Asha"])).toBe("Asha");
    expect(joinNames(["Asha", "Ravi"])).toBe("Asha and Ravi");
    expect(joinNames(["Asha", "Ravi", "Meera"])).toBe("Asha, Ravi and Meera");
  });
});

describe("the list of instructors an owner sends", () => {
  const id = (n: number) => `00000000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`;
  const parse = (userIds: string[]) =>
    setCourseInstructorsSchema.safeParse({ tenantSlug: "studio", courseId: id(0), userIds }).success;

  it("may be empty, and names nobody twice and at most ten people", () => {
    expect(parse([])).toBe(true);
    expect(parse([id(1), id(2)])).toBe(true);
    expect(parse([id(1), id(1)])).toBe(false);
    expect(parse(Array.from({ length: 11 }, (_, i) => id(i)))).toBe(false);
  });
});
