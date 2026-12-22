import { test, expect, type Page } from "@playwright/test";

/**
 * The unit schedule entry grid, end to end: an admin opens Medical/Surgical
 * from the Unit Schedule list, goes to the next pay period, taps a
 * day in Aisha Patel's row and chooses Day, sees the Day RN running count move and the shift
 * survive a reload, then takes it off again with the Remove tool. The spec
 * puts everything back so it can rerun against the same seeded database.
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

/** "Wed, Jan 13": the Wednesday of the pay period after this one (14 days from Sunday, Aug 23, 2026). */
function wednesdayOfNextPeriod(): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
  const DAY = 86_400_000;
  const anchor = Date.parse("2026-08-23T12:00:00Z");
  const periods = Math.floor((Date.parse(`${today}T12:00:00Z`) - anchor) / DAY / 14);
  const d = new Date(anchor + ((periods + 1) * 14 + 3) * DAY);
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }).format(d);
}

test("an admin places and removes a shift on the pay period unit schedule", async ({ page }) => {
  test.setTimeout(120_000);
  await signInAdmin(page);

  await page.goto("/admin/unit-schedule");
  await page.getByRole("link", { name: /Medical\/Surgical/ }).click();
  await expect(page.getByRole("heading", { name: "Medical/Surgical schedule" })).toBeVisible();
  await page.getByRole("link", { name: "Next pay period" }).click();
  await page.waitForURL(/period=/);

  const day = wednesdayOfNextPeriod();
  const count = page.getByRole("button", { name: new RegExp(`^Day RN on ${day}:`) });
  const scheduled = async () => Number(/(\d+) scheduled/.exec((await count.getAttribute("aria-label")) ?? "")![1]);
  const before = await scheduled();

  await page.getByRole("button", { name: new RegExp(`^Aisha Patel, ${day}: nothing scheduled.*tap to add a shift$`) }).click();
  await page.getByRole("dialog", { name: "Aisha Patel" }).getByRole("button", { name: /^Day ?07:00/ }).click();
  const placed = page.getByRole("button", { name: new RegExp(`^Aisha Patel, ${day}: D,`) });
  await expect(placed).toBeVisible();
  await expect(count).toHaveAttribute("aria-label", new RegExp(`${before + 1} scheduled`));

  await page.reload();
  await expect(placed).toBeVisible();

  await page.getByRole("radio", { name: /Remove/ }).click();
  await page.getByRole("button", { name: new RegExp(`^Aisha Patel, ${day}: D,.*tap to remove$`) }).click();
  await expect(page.getByRole("button", { name: new RegExp(`^Aisha Patel, ${day}: nothing scheduled`) })).toBeVisible();
  await expect(count).toHaveAttribute("aria-label", new RegExp(`${before} scheduled`));
});
