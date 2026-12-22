import { test, expect, type Browser, type Page } from "@playwright/test";

/** What a manager, a unit clerk and a scheduler each get after signing in. */

async function signIn(browser: Browser, portal: "Admin" | "Staff", email: string, password: string, home: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto("/login");
  await page.getByRole("radio", { name: portal }).click();
  await page.fill('input[id="email"]', email);
  await page.fill('input[id="password"]', password);
  await page.getByRole("button", { name: "Sign In to Portal" }).click();
  await page.waitForURL((url) => url.pathname === home);
  return page;
}

test("a manager works in their own unit and is kept out of the schedulers' pages", async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await signIn(browser, "Admin", "manager@staffly.com", "admin123", "/admin");

  await page.getByRole("button", { name: "Open menu" }).click();
  const menu = page.getByRole("dialog", { name: "Menu" });
  await expect(menu.getByRole("link", { name: "Shift Swaps" })).toBeVisible();
  await expect(menu.getByRole("link", { name: "Staff", exact: true })).toHaveCount(0);
  await expect(menu.getByText("View as")).toHaveCount(0);

  await page.goto("/admin/unit-schedule");
  const units = page.getByRole("main").getByRole("listitem");
  await expect(units).toHaveCount(1);
  await units.getByRole("link").click();
  await expect(page.getByRole("radiogroup", { name: "What a tap on the grid does" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Usual numbers" })).toHaveCount(0);

  for (const path of ["/admin/workers", "/admin/staffing-targets", "/admin/schedule", "/worker/shifts"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/admin$/);
  }
});

test("a unit clerk has their own schedule, and only looks at the unit's", async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await signIn(browser, "Staff", "clerk@staffly.com", "worker123", "/worker");
  await page.goto("/worker/schedule");
  await page.getByRole("button", { name: /New Request/ }).click();
  await expect(page.getByText("Shift Giveaway")).toBeVisible();

  await page.goto("/worker/location");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Emergency/);
  await expect(page.getByText("Read-only", { exact: true })).toBeVisible();
  await expect(page.getByRole("main").locator('a[href*="/shifts/"]')).toHaveCount(0);
  await expect(page.getByRole("main").getByText("Grace Adebayo").first()).toBeVisible();
  for (const path of ["/admin", "/admin/unit-schedule"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/worker$/);
  }
});

test("a scheduler hand-picks someone for a callout", async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await signIn(browser, "Admin", "admin@staffly.com", "admin123", "/admin");
  await page.locator('main a[href^="/admin/shifts/c"]').first().click();
  await page.getByRole("button", { name: "Pick staff" }).click();
  const list = page.getByRole("list", { name: "Staff to add" });
  await list.getByRole("checkbox").first().check();
  await page.getByRole("button", { name: "Contact 1 person" }).click();
  await expect(page.getByText(/^Contacted /)).toBeVisible();
  await expect(page.getByText("Staff added to the callout")).toBeVisible();
});

test("a manager drafts their unit's schedule, a clerk can only look, and a nurse can't open it", async ({ browser }) => {
  test.setTimeout(180_000);
  const manager = await signIn(browser, "Admin", "manager@staffly.com", "admin123", "/admin");
  await manager.goto("/admin/schedule-planner");
  const units = manager.getByRole("main").getByRole("listitem");
  await expect(units).toHaveCount(1);
  await units.getByRole("link").click();
  await manager.getByRole("button", { name: "Start draft" }).click();
  await manager.getByRole("link", { name: "Month", exact: true }).click();
  const cell = manager.getByRole("button", { name: /^Maria Santos, \w+, \w+ 10:/ });
  await cell.click();
  await expect(cell).toHaveAccessibleName(/: D,/);

  const clerk = await signIn(browser, "Staff", "clerk@staffly.com", "worker123", "/worker");
  await clerk.goto("/worker/location");
  await clerk.getByRole("link", { name: "Draft schedule" }).click();
  await expect(clerk.getByRole("heading", { name: "Emergency Department draft schedule" })).toBeVisible();
  const main = clerk.getByRole("main");
  await expect(main.getByText(/^Draft, 1 shift\./)).toBeVisible();
  await main.getByRole("link", { name: "Month", exact: true }).click();
  await expect(main.getByText(/^Maria Santos, \w+, \w+ 10:/)).toHaveCount(1);
  await expect(main.locator("table").getByRole("button")).toHaveCount(0);
  await expect(main.getByRole("button", { name: /Publish|Discard/ })).toHaveCount(0);
  await expect(main.getByText("Not available")).toHaveCount(0);

  const nurse = await signIn(browser, "Staff", "worker1@staffly.com", "worker123", "/worker");
  await nurse.goto("/worker/location/draft");
  await expect(nurse).toHaveURL(/\/worker$/);

  await manager.getByRole("button", { name: "Discard draft" }).click();
  await manager.getByRole("dialog").getByRole("button", { name: "Discard draft" }).click();
  await expect(manager.getByRole("button", { name: "Start draft" })).toBeVisible();
  await clerk.reload();
  await expect(clerk.getByText("No draft right now")).toBeVisible();
});
