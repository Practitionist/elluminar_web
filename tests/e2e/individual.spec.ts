import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";

import { fromEmail, newLearner, open, query, signedIn, uniqueEmail, visitor } from "./support/people";

test("a learner joins a free course in one click", async ({ browser }) => {
  const page = await (await newLearner(browser)).newPage();
  await open(page, "/courses/demo-academy/git-in-an-afternoon");
  await page.getByRole("button", { name: "Enrol for free" }).click();
  await expect(page).toHaveURL(/\/learn$/);
  await expect(page.getByText("Git in an Afternoon").first()).toBeVisible();
});

// It stops before “Checkout”: the payment window is Razorpay's own page on Razorpay's servers. What
// follows a payment is in `tests/integration/individual-journey.test.ts`.
test("a learner tries a coupon in the cart, as far as the payment", async ({ browser }) => {
  const page = await (await newLearner(browser)).newPage();
  await open(page, "/courses/northwind-studio/data-pipelines");
  await page.getByRole("button", { name: "Add to cart" }).click();
  await expect(page).toHaveURL(/\/cart$/);
  await expect(page.getByText("Reliable Data Pipelines")).toBeVisible();

  await page.getByLabel("Coupon code").fill("NOSUCHCODE");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByText("That code doesn't work for what's in your cart.")).toBeVisible();

  await page.getByLabel("Coupon code").fill("demo10");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByText("New total")).toBeVisible();
  await expect(page.getByText("₹450", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Checkout", exact: true })).toBeEnabled();
});

test("a project's page says what is bought and what comes back", async ({ page }) => {
  await open(page, "/projects/demo-academy/rate-limited-api");
  await expect(page.getByRole("heading", { name: "Rate-Limited Public API" })).toBeVisible();
  await expect(page.getByText(/After that you get back half of what you paid/)).toBeVisible();
  await page.getByRole("button", { name: "Add to cart" }).click();
  await expect(page).toHaveURL(/\/cart$/);
  await expect(page.getByText("Rate-Limited Public API")).toBeVisible();
});

test("a student opens the project that the college gave them", async ({ browser }) => {
  const student = "aditi@nalanda.test";
  const [run] = await query<{ id: string }>(
    "select i.id from project_runs i join users u on u.id = i.user_id where u.email = $1",
    [student],
  );
  const page = await (await signedIn(browser, student)).newPage();
  await open(page, `/learn/projects/${run!.id}`);
  await expect(page.getByRole("heading", { name: "Job Queue with Retries" })).toBeVisible();
  await expect(page.getByText("pending kickoff")).toBeVisible();
});

test("anyone checks a certificate by its code", async ({ page }) => {
  await open(page, "/verify");
  await page.getByPlaceholder("XXXX-XXXX-XXXX").fill("nx7k-4mpq-w2tr");
  await page.getByRole("button", { name: "Verify", exact: true }).click();
  await expect(page.getByText("Valid credential")).toBeVisible();
  // Exact: the page's title, which is read out to screen readers, holds the name too.
  await expect(page.getByText("Rahul Nair", { exact: true })).toBeVisible();
  await open(page, "/verify/NX7K-4MPQ-W2TR/certificate");
  await expect(page.getByText("This certifies that")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Rahul Nair" })).toBeVisible();
});

test("a visitor signs up from a course, puts an invitation off, and is back at the course", async ({
  browser,
}) => {
  test.slow();
  const COURSE = "/courses/demo-academy/git-in-an-afternoon";
  const email = uniqueEmail("ravi");
  await query(
    `insert into invitations (id, organization_id, email, role, token_hash, expires_at, inviter_id, updated_at)
     select $1, o.id, $2, 'ORG_STUDENT', $3, now() + interval '3 days', u.id, now()
     from organizations o, users u where o.slug = 'nalanda' and u.email = 'registrar@nalanda.test'`,
    [randomUUID(), email, randomUUID()],
  );
  const page = await (await visitor(browser)).newPage();
  await open(page, COURSE);
  await page.getByRole("banner").getByRole("button", { name: "Get started" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Ravi Rao");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(`rehearsal ${email}`);
  await page.getByRole("radio", { name: "Yes" }).check();
  await page.getByRole("checkbox", { name: /I accept the Terms/ }).check();
  await page.getByRole("button", { name: "Create account" }).click();
  const code = await fromEmail(email, /type this code[^:]*: (\d{6})/);
  await page.getByLabel("Code", { exact: true }).fill(code);
  await page.getByRole("button", { name: "Confirm", exact: true }).click();

  await expect(page.getByText("You have an invitation")).toBeVisible();
  await expect(page.getByText("Nalanda University")).toBeVisible();
  await page.getByRole("button", { name: "Decide later" }).click();
  await expect(page).toHaveURL(new RegExp(`${COURSE}$`));

  await open(page, "/learn");
  await page.getByRole("link", { name: "Read the invitation" }).click();
  await page.getByRole("button", { name: "Read the invitation" }).click();
  await expect(page.getByText("Join Nalanda University")).toBeVisible();
});
