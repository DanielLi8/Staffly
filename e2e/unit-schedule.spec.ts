import { test, expect, type Page } from "@playwright/test";

/**
 * The unit schedule entry grid, end to end: an admin opens Medical/Surgical
 * from the Unit Schedule list, goes to next month, puts Aisha Patel on a Day
 * shift with one tap, sees the Day RN running count move and the shift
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

/** "Wed, Jan 10" for the 10th of next month (hospital calendar). */
function tenthOfNextMonth(): string {
  const now = new Date();
  const [y, m] = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit" })
    .format(now)
    .split("-")
    .map(Number);
  const d = new Date(Date.UTC(m === 12 ? y + 1 : y, m === 12 ? 0 : m, 10, 12));
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }).format(d);
}

test("an admin places and removes a shift on the monthly unit schedule", async ({ page }) => {
  test.setTimeout(120_000);
  await signInAdmin(page);

  await page.goto("/admin/unit-schedule");
  await page.getByRole("link", { name: /Medical\/Surgical/ }).click();
  await expect(page.getByRole("heading", { name: "Medical/Surgical schedule" })).toBeVisible();
  await page.getByRole("link", { name: "Next month" }).click();
  await page.waitForURL(/month=/);

  const day = tenthOfNextMonth();
  const count = page.getByRole("button", { name: new RegExp(`^Day RN on ${day}:`) });
  const scheduled = async () => Number(/(\d+) scheduled/.exec((await count.getAttribute("aria-label")) ?? "")![1]);
  const before = await scheduled();

  await page.getByRole("button", { name: new RegExp(`^Aisha Patel, ${day}: nothing scheduled, tap to place D$`) }).click();
  const placed = page.getByRole("button", { name: new RegExp(`^Aisha Patel, ${day}: D,`) });
  await expect(placed).toBeVisible();
  await expect(count).toHaveAttribute("aria-label", new RegExp(`${before + 1} scheduled`));

  await page.reload();
  await expect(placed).toBeVisible();

  await page.getByRole("radio", { name: /Remove/ }).click();
  await page.getByRole("button", { name: new RegExp(`^Aisha Patel, ${day}: D, tap to remove$`) }).click();
  await expect(page.getByRole("button", { name: new RegExp(`^Aisha Patel, ${day}: nothing scheduled`) })).toBeVisible();
  await expect(count).toHaveAttribute("aria-label", new RegExp(`${before} scheduled`));
});
