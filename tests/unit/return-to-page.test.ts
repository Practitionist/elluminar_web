import { NextRequest } from "next/server";
import { createElement } from "react";
import { beforeEach, expect, it, vi } from "vitest";

import ForgotPasswordPage from "@/app/(auth)/forgot-password/page";
import SignInPage from "@/app/(auth)/sign-in/page";
import SignUpPage from "@/app/(auth)/sign-up/page";
import { EmailCodeForm } from "@/components/auth/email-code-form";
import { HeaderAuth } from "@/components/marketing/header-auth";
import proxy from "@/proxy";

import { renderPage } from "../support/render";

/** Each step of signing in keeps the page the person came from, and drops an address of another site. */

const state = vi.hoisted(() => ({ next: "", pathname: "/" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => state.pathname,
  useSearchParams: () => new URLSearchParams({ next: state.next }),
}));
vi.mock("@/lib/auth/client", () => ({
  authClient: {},
  useSession: () => ({ data: null, isPending: false }),
}));

const COURSE = "/courses/demo-academy/system-design";
const ENCODED = encodeURIComponent(COURSE);
beforeEach(() => {
  state.next = COURSE;
});

const steps = () => [
  { page: createElement(SignInPage), links: ["/sign-up", "/forgot-password"] },
  { page: createElement(SignUpPage), links: ["/sign-in"] },
  { page: createElement(ForgotPasswordPage), links: ["/sign-in"] },
];

it("the links between the pages keep it", async () => {
  for (const { page, links } of steps()) {
    const html = await renderPage(page);
    for (const link of links) expect(html).toContain(`href="${link}?next=${ENCODED}"`);
  }
  const code = await renderPage(
    createElement(EmailCodeForm, { email: "a@example.test", password: "x", next: COURSE }),
  );
  expect(code).toContain(`href="/sign-in?next=${ENCODED}"`);
  expect(code).toContain(`href="/forgot-password?next=${ENCODED}"`);
});

it.each(["https://evil.example/x", "//evil.example", "/\\evil.example", "/.//evil.example"])(
  "none of them passes %s on",
  async (hostile) => {
    state.next = hostile;
    for (const { page } of steps()) {
      const html = await renderPage(page);
      expect(html).not.toContain("evil");
      expect(html).toContain("next=%2Flearn");
    }
  },
);

it("the site's header brings a visitor back to the course, and from the home page to nothing special", async () => {
  state.pathname = COURSE;
  const onCourse = await renderPage(createElement(HeaderAuth));
  expect(onCourse).toContain(`href="/sign-up?next=${ENCODED}"`);
  expect(onCourse).toContain(`href="/sign-in?next=${ENCODED}"`);
  state.pathname = "/";
  expect(await renderPage(createElement(HeaderAuth))).toContain('href="/sign-up"');
});

it("a page that needs a sign-in is asked for again with its filters", () => {
  const response = proxy(new NextRequest("http://localhost:3000/org/acme/roster?tab=1&q=a"));
  const to = new URL(response.headers.get("location")!);
  expect(to.pathname).toBe("/sign-in");
  expect(to.searchParams.get("next")).toBe("/org/acme/roster?tab=1&q=a");
});
