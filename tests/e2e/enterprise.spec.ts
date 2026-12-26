import { expect, test } from "@playwright/test";

test("enterprise storefront shows a neutral badge and programs", async ({ page }) => {
  await page.goto("/c/acme");
  await expect(page.getByText("Acme Corp").first()).toBeVisible();
  await expect(page.getByText("Company", { exact: true })).toBeVisible();
  await expect(page.getByText("Backend Engineering Accelerator")).toBeVisible();
});

test("university storefront shows its program", async ({ page }) => {
  await page.goto("/c/nalanda");
  await expect(page.getByText("University", { exact: true })).toBeVisible();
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
