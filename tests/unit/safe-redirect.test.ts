import { describe, expect, it } from "vitest";

import {
  afterAnswerPath,
  afterSignInPath,
  authHref,
  invitationsNextPath,
  safeNextPath,
} from "@/lib/auth/safe-redirect";

/** Everything a crafted link could put in `next` to lead to another site. */
const HOSTILE = [
  "https://evil.example",
  "//evil.example",
  "//evil.example/learn",
  "/\\evil.example",
  "/\\/evil.example",
  "/\t/evil.example",
  "/\n/evil.example",
  "/.//evil.example",
  "/learn/..//evil.example",
  "/learn\\..\\evil",
  "javascript:alert(1)",
  "data:text/html,x",
  "evil.example",
  " /learn",
];

describe("safeNextPath", () => {
  it.each(["/learn", "/accept-invitation/abc", "/cart?x=1#y", "/c/acme/courses"])(
    "keeps same-origin path %s",
    (path) => {
      expect(safeNextPath(path)).toBe(path);
    },
  );

  it.each([
    null,
    undefined,
    "",
    "learn",
    ...HOSTILE,
  ])("falls back for %j", (value) => {
    expect(safeNextPath(value)).toBe("/learn");
  });

  it("uses the supplied fallback", () => {
    expect(safeNextPath("//evil.example", "/")).toBe("/");
  });
});

describe("the way through signing in", () => {
  const COURSE = "/courses/demo-academy/system-design";

  it("leads by the waiting invitations to the page the person came from", () => {
    expect(afterSignInPath(COURSE)).toBe(`/invitations?next=${encodeURIComponent(COURSE)}`);
    expect(afterSignInPath("/cart?coupon=A&x=1#pay")).toBe(
      "/invitations?next=%2Fcart%3Fcoupon%3DA%26x%3D1%23pay",
    );
  });

  it("goes straight back to an invitation that was opened by its own link, and does not nest", () => {
    expect(afterSignInPath("/accept-invitation/abc")).toBe("/accept-invitation/abc");
    expect(afterSignInPath("/invitations?next=%2Fcart")).toBe("/invitations?next=%2Fcart");
  });

  it.each(HOSTILE)("ends on our own dashboard for %j", (value) => {
    expect(afterSignInPath(value)).toBe("/invitations?next=%2Flearn");
    expect(invitationsNextPath(value)).toBe("/learn");
    expect(afterAnswerPath(value)).toBe("/invitations?next=%2Flearn");
  });

  it("never sends the list of invitations back to itself", () => {
    expect(invitationsNextPath("/invitations?next=%2Finvitations")).toBe("/learn");
    expect(invitationsNextPath("/invitations/1")).toBe("/learn");
    expect(invitationsNextPath(COURSE)).toBe(COURSE);
  });

  it("after an answer: the page they came from, or where the new member's organization works", () => {
    expect(afterAnswerPath(COURSE, "/learn/org")).toBe(afterSignInPath(COURSE));
    expect(afterAnswerPath("/learn", "/learn/org")).toBe("/invitations?next=%2Flearn%2Forg");
    expect(afterAnswerPath("/learn")).toBe("/invitations?next=%2Flearn");
  });

  it.each([COURSE, "/projects/demo-academy/api", "/c/demo-academy", "/cart", "/pricing", "/courses"])(
    "a sign-up link on %s brings the visitor back",
    (path) => expect(authHref("/sign-up", path)).toBe(`/sign-up?next=${encodeURIComponent(path)}`),
  );

  it.each(["/", "/about", "/coursesque", null])("one on %j does not", (path) =>
    expect(authHref("/sign-in", path)).toBe("/sign-in"),
  );
});
