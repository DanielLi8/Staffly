import { test, expect, type Page } from "@playwright/test";

/**
 * The staffing targets page, end to end: an admin opens Medical/Surgical from
 * the Staffing Targets list, raises the weekday Day RN number, saves, and sees
 * it persist across a reload with a "who and when" line in the change history;
 * then picks two dates on the
 * calendar, sets their number together, and puts them back. Every change is put back so the
 * spec can rerun against the same seeded database.
 */

const ADMIN = { email: "admin@staffly.com", password: "admin123", name: "Sarah Chen" };

async function signInAdmin(page: Page) {
  await page.goto("/login");
  await page.getByRole("radio", { name: "Admin" }).click();
  await page.fill('input[id="email"]', ADMIN.email);
  await page.fill('input[id="password"]', ADMIN.password);
  await page.getByRole("button", { name: "Sign In to Portal" }).click();
  await page.waitForURL("**/admin**");
}

test("an admin edits a weekday target and the numbers for picked dates", async ({ page }) => {
  test.setTimeout(120_000);
  await signInAdmin(page);

  await page.goto("/admin/staffing-targets");
  await page.getByRole("link", { name: /Medical\/Surgical/ }).click();
  await expect(page.getByRole("heading", { name: "Medical/Surgical staffing" })).toBeVisible();

  const dayRnWeekdays = page.getByRole("textbox", { name: "Day RN, weekdays", exact: true });
  const before = Number(await dayRnWeekdays.inputValue());

  await page.getByRole("button", { name: "Increase Day RN, weekdays" }).click();
  await expect(dayRnWeekdays).toHaveValue(String(before + 1));
  await expect(page.getByText("1 unsaved change")).toBeVisible();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status")).toContainText("Saved 1 change.");

  await page.reload();
  await expect(dayRnWeekdays).toHaveValue(String(before + 1));
  const history = page.getByRole("region", { name: "Change history" });
  await expect(history.getByText(`Day RN, Weekdays: ${before} → ${before + 1}`).first()).toBeVisible();
  await expect(history.getByText(ADMIN.name).first()).toBeVisible();

  // Two dates next month, clear of the ones the seed changes.
  const card = page.getByRole("region", { name: "Specific dates" });
  await card.getByRole("button", { name: "Next month" }).click();
  await card.getByRole("button", { name: / 20, \d+ needed/ }).click();
  await card.getByRole("button", { name: / 21, \d+ needed/ }).click();
  await expect(card.getByText("2 dates picked")).toBeVisible();
  await card.getByRole("textbox", { name: "Night RN, picked dates" }).fill("9");
  await card.getByLabel(/Reason/).fill("E2E census spike");
  await card.getByRole("button", { name: "Save 2 dates" }).click();
  await expect(page.getByRole("status")).toContainText("Saved for 2 dates.");

  const row = card.getByRole("listitem").filter({ hasText: "E2E census spike" }).first();
  await expect(row).toContainText("Night RN 9");

  // Put everything back.
  await row.getByRole("button", { name: /Back to usual/ }).click();
  await expect(page.getByRole("status")).toContainText("2 dates are back to the usual numbers.");
  await expect(row).toHaveCount(0);

  await page.getByRole("button", { name: "Decrease Day RN, weekdays" }).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status")).toContainText("Saved 1 change.");
  await expect(dayRnWeekdays).toHaveValue(String(before));
});
