import { test, expect, type Page } from "@playwright/test";

/**
 * The schedule planner, end to end: an admin starts the next two months on
 * Medical/Surgical, sees the seeded rotations drawn in, adds a part-timer,
 * then discards the draft. Nothing is published, so the spec can rerun
 * against the same database (publishing is covered in tests/db).
 */

const ADMIN = { email: "admin@staffly.com", password: "admin123" };

async function signInAdmin(page: Page) {
  await page.goto("/login");
  await page.getByRole("radio", { name: "Admin" }).click();
  await page.fill('input[id="email"]', ADMIN.email);
  await page.fill('input[id="password"]', ADMIN.password);
  await page.getByRole("button", { name: "Sign In to Portal" }).click();
  await page.waitForURL("**/admin**");
}

test("an admin builds a two-month draft from rotations and fills a gap", async ({ page }) => {
  test.setTimeout(120_000);
  await signInAdmin(page);
  await page.goto("/admin/schedule-planner");
  await page.getByRole("link", { name: /Medical\/Surgical/ }).click();
  await expect(page.getByRole("heading", { name: "Medical/Surgical planner" })).toBeVisible();

  await page.getByRole("button", { name: /Grace Liu/ }).click();
  const dialog = page.getByRole("dialog", { name: "Grace Liu's rotation" });
  await expect(dialog.getByLabel("Repeats every")).toHaveValue("6");
  await dialog.getByRole("button", { name: "Cancel" }).click();

  await page.getByRole("button", { name: "Start draft" }).click();
  await expect(page.getByRole("button", { name: "Publish" })).toBeEnabled();
  await expect(page.getByRole("button", { name: /^Grace Liu, .*from rotation/ }).first()).toBeVisible();

  // Day 10 is well inside the month, so no shift from this month is near it.
  const cell = page.getByRole("button", { name: /^Sofia Romano, \w+, \w+ 10:/ });
  await expect(cell).toHaveAccessibleName(/nothing scheduled/);
  await cell.click();
  await expect(cell).toHaveAccessibleName(/: D,/);
  await page.reload();
  await expect(cell).toHaveAccessibleName(/: D,/);

  await page.getByRole("button", { name: "Discard draft" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Discard draft" }).click();
  await expect(page.getByRole("button", { name: "Start draft" })).toBeVisible();
});
