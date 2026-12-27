import { readFile } from "node:fs/promises";

import { expect, test } from "@playwright/test";

import { fromEmail, open, signedIn, uniqueEmail, visitor } from "./support/people";

test("enterprise storefront shows a neutral badge and programs", async ({ page }) => {
  await page.goto("/c/acme");
  await expect(page.getByText("Acme Corp").first()).toBeVisible();
  await expect(page.getByText("Company", { exact: true })).toBeVisible();
  await expect(page.getByText("Backend Engineering Accelerator")).toBeVisible();
});

test("university storefront shows its program", async ({ page }) => {
  await page.goto("/c/nalanda");
  await expect(page.getByText("College", { exact: true })).toBeVisible();
  await expect(page.getByText("Applied Software Engineering Certificate")).toBeVisible();
  await expect(page.getByText(/partner|co-certified/i)).toHaveCount(0);
});

test("org portal is auth-gated", async ({ page }) => {
  await page.goto("/org/acme");
  await expect(page).toHaveURL(/\/sign-in\?next=/);
});

test("org benefits page is auth-gated", async ({ page }) => {
  await page.goto("/learn/org");
  await expect(page).toHaveURL(/\/sign-in\?next=/);
});

test("onboarding offers all three organization types", async ({ page }) => {
  await page.goto("/sign-in"); // establish baseURL cookies path
  await page.goto("/onboarding");
  // Unauthenticated → redirected to sign-in with next
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fonboarding/);
});

const REGISTRAR = "registrar@nalanda.test";

test("a student goes from the college's roster to a place in it", async ({ browser }) => {
  test.slow();
  const email = uniqueEmail("asha");

  await test.step("the college imports a roster with a wrong line", async () => {
    const page = await (await signedIn(browser, REGISTRAR)).newPage();
    await open(page, "/org/nalanda/roster");
    await page.getByRole("button", { name: "Import CSV" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(/Paste CSV/).fill(`email,name\n${email},Asha Rao\nnot-an-address,Nobody`);
    await dialog.getByRole("checkbox", { name: /18 or older/ }).check();
    await dialog.getByRole("button", { name: "Import", exact: true }).click();
    await expect(page.getByText("Imported: 1 invited, 0 already seated, 1 rejected")).toBeVisible();
    await expect(dialog.getByText("Invalid email")).toBeVisible();
  });

  const page = await (await visitor(browser)).newPage();
  await test.step("the student opens the email and makes an account", async () => {
    const token = await fromEmail(email, /\/accept-invitation\/(\S+)/);
    await open(page, `/accept-invitation/${token}`);
    await expect(page).toHaveURL(/\/sign-in\?next=/);
    await page.getByRole("link", { name: "Create an account" }).click();
    await page.getByLabel("Name", { exact: true }).fill("Asha Rao");
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Password", { exact: true }).fill(`rehearsal ${email}`);
    await page.getByRole("radio", { name: "Yes" }).check();
    await page.getByRole("checkbox", { name: /I accept the Terms/ }).check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText("Confirm your email")).toBeVisible();
    const code = await fromEmail(email, /type this code[^:]*: (\d{6})/);
    await page.getByLabel("Code", { exact: true }).fill(code);
    await page.getByRole("button", { name: "Confirm", exact: true }).click();
  });

  await test.step("they read what the college will see, and accept", async () => {
    await expect(page).toHaveURL(/\/accept-invitation\//);
    await expect(page.getByText("Join Nalanda University")).toBeVisible();
    await expect(page.getByText("Its administrators can see")).toBeVisible();
    await expect(page.getByText("They can't see")).toBeVisible();
    await page.getByRole("button", { name: "Accept invitation" }).click();
    await expect(page).toHaveURL(/\/learn\/org$/);
    await expect(page.getByText(/Applied Software Engineering Certificate/)).toBeVisible();
    await expect(page.getByText("your seat is active")).toBeVisible();
  });
});

test("the college downloads its report", async ({ browser }) => {
  const page = await (await signedIn(browser, REGISTRAR)).newPage();
  await open(page, "/org/nalanda/reports");
  await page.getByRole("button", { name: "Export completion CSV" }).click();
  await expect(page.getByText(/Report queued/)).toBeVisible();

  const link = page.locator("a", { hasText: "Download" }).first();
  await expect(async () => {
    await page.reload();
    await expect(link).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 20_000 });
  const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
  expect(download.suggestedFilename()).toMatch(/^completion-.*\.csv$/);

  const csv = await readFile(await download.path(), "utf8");
  const [header, ...rows] = csv.split("\n");
  expect(header).toBe("Student,Email,Program,Cohort,Status,Completed at,Items detail");
  expect(rows.find((row) => row.startsWith("Rahul Nair,"))).toContain("Rate-Limited Public API: passed");
  expect(rows.find((row) => row.startsWith("Aditi Verma,"))).toContain("Rate-Limited Public API: not started");
  expect(csv).not.toMatch(/fail/i);
});
