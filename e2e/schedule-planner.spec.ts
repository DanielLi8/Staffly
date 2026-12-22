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
  // A built-in template lays out the whole pattern: two weeks of days, two of nights.
  await dialog.getByRole("group", { name: "Shifts they work, in order" }).getByRole("button", { name: "Night", exact: true }).click();
  await dialog.getByLabel("Days they work").selectOption({ label: "5 a week, every other weekend" });
  await dialog.getByRole("button", { name: "Use this template" }).click();
  await expect(dialog.getByLabel("Repeats every")).toHaveValue("4");
  await expect(dialog.getByRole("button", { name: "Week 2 Sunday: D" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Week 4 Sunday: N" })).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();

  await page.getByRole("button", { name: "Start draft" }).click();
  await expect(page.getByRole("button", { name: "Publish" })).toBeEnabled();
  await expect(page.getByRole("button", { name: /^Grace Liu, .*from rotation/ }).first()).toBeVisible();

  // Opens on two weeks, pages on from there, and has the month as an overview.
  await expect(page.getByRole("columnheader", { name: /^\w+, \w+ \d+$/ })).toHaveCount(14);
  await page.getByRole("link", { name: "Next pay period" }).click();
  await expect(page).toHaveURL(/period=/);
  await page.goto(page.url().split("?")[0]);
  await page.getByRole("link", { name: "Month", exact: true }).click();
  await expect(page).toHaveURL(/month=/);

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
