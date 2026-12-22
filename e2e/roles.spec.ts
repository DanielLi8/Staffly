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

test("a unit clerk only sees their unit's schedule, read-only", async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await signIn(browser, "Staff", "clerk@staffly.com", "worker123", "/worker/location");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Emergency/);
  await expect(page.getByText("Read-only", { exact: true })).toBeVisible();
  await expect(page.getByRole("main").locator('a[href*="/shifts/"]')).toHaveCount(0);
  await expect(page.getByRole("main").getByText("Grace Adebayo")).toHaveCount(0);
  for (const path of ["/admin", "/worker", "/worker/shifts", "/worker/schedule"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/worker\/location$/);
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
