import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));

import {
  joinNames,
  mayShowAuthor,
  mayShowInstructor,
  namedNotice,
  type NamedMember,
} from "@/lib/content-names";
import { setCourseInstructorsSchema } from "@/lib/validation/course";

const member = (
  over: Partial<Omit<NamedMember, "user">> = {},
  user: Partial<NamedMember["user"]> = {},
): NamedMember => ({
  status: "ACTIVE",
  role: "ORG_INSTRUCTOR",
  ...over,
  user: { id: "u", name: "Asha", banned: false, erasedAt: null, ...user },
});

describe("whose name a public page may show", () => {
  it.each([
    ["on the team", member(), true, true],
    ["left the studio", member({ status: "REMOVED" }), false, true],
    ["lost the teaching role", member({ role: "ORG_STUDENT" }), false, true],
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

describe("what a named person reads", () => {
  const notice = (published: boolean, shown: boolean, as: "instructor" | "author" = "instructor") =>
    namedNotice({ as, studio: "Demo Academy", title: "Testing", published, shown });

  it("says who, what, whether the name is shown, and how to object", () => {
    const { title, body, actionUrl } = notice(true, false);
    expect(title).toBe("Demo Academy named you as instructor of a course");
    expect(body).toContain("Testing: The public page shows your name only if you agree");
    expect(body).toContain("If you don't teach this course, ask the studio");
    expect(body).toContain("/complaints");
    expect(actionUrl).toBe("/account/consent");
    expect(notice(true, false, "author").body).toContain("If you didn't write this project");
  });

  it("says that the name is shown only when it is", () => {
    expect(notice(true, true).body).toContain("your name is now shown");
    expect(notice(false, true).body).toContain("once the page is public");
    expect(notice(false, true).body).not.toContain("now shown");
  });
});

describe("the list of instructors an owner sends", () => {
  const id = (n: number) => `00000000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`;
  const parse = (userIds: string[]) =>
    setCourseInstructorsSchema.safeParse({ tenantSlug: "studio", courseId: id(0), userIds }).success;

  const mixed = "00000000-0000-7000-8000-0000000000ab";

  it("comes back in the lower case the database uses, and says what is wrong with it", () => {
    const base = { tenantSlug: "studio", courseId: id(0) };
    expect(
      setCourseInstructorsSchema.parse({ ...base, userIds: [mixed.toUpperCase()] }).userIds,
    ).toEqual([mixed]);
    const tooMany = setCourseInstructorsSchema.safeParse({
      ...base,
      userIds: Array.from({ length: 11 }, (_, i) => id(i)),
    });
    expect(tooMany.error?.issues.map((i) => i.message)).toEqual(["Name at most 10 people."]);
  });

  it("may be empty, and names nobody twice and at most ten people", () => {
    expect(parse([])).toBe(true);
    expect(parse([id(1), id(2)])).toBe(true);
    expect(parse([id(1), id(1)])).toBe(false);
    expect(parse([mixed, mixed.toUpperCase()])).toBe(false);
    expect(parse(Array.from({ length: 11 }, (_, i) => id(i)))).toBe(false);
  });
});
