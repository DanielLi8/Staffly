import path from "node:path";
import { test, expect, type Browser, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";

/**
 * Seniority and straight-time pay, end to end: an admin uploads the Excel
 * seniority list; a nurse for whom a shift is overtime agrees on their bid to
 * work it at straight time; the admin awards it that way and the activity log
 * keeps the record.
 */

const ADMIN = { email: "admin@staffly.com", password: "admin123" };
const HOUR = 3_600_000;
const prisma = new PrismaClient();
const created: string[] = [];

test.afterAll(async () => {
  await prisma.notification.deleteMany({ where: { shiftId: { in: created } } });
  await prisma.shift.deleteMany({ where: { id: { in: created } } });
  await prisma.user.updateMany({ data: { seniorityHours: null } });
  await prisma.$disconnect();
});

async function signIn(browser: Browser, portal: "Admin" | "Staff", creds: { email: string; password: string }): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto("/login");
  await page.getByRole("radio", { name: portal }).click();
  await page.fill('input[id="email"]', creds.email);
  await page.fill('input[id="password"]', creds.password);
  await page.getByRole("button", { name: "Sign In to Portal" }).click();
  await page.waitForURL(portal === "Admin" ? "**/admin**" : "**/worker**");
  return page;
}

test("an admin uploads the seniority list from Excel", async ({ browser }) => {
  const admin = await signIn(browser, "Admin", ADMIN);
  await admin.goto("/admin/workers");
  await admin.getByRole("link", { name: "Seniority list" }).click();
  await admin.waitForURL("**/admin/workers/seniority");
  await admin.getByLabel("Seniority list file").setInputFiles(path.join(__dirname, "../tests/fixtures/seniority-list.xlsx"));

  await expect(admin.getByText("Row 10, Someone Unknown: Nobody in Staffly matches")).toBeVisible();
  await admin.getByRole("button", { name: /^Save hours for \d+ people$/ }).click();
  await expect(admin.getByText(/^Saved\. Hours changed for \d+ people\.$/)).toBeVisible();

  const order = admin.getByRole("region", { name: "Current order" }).getByRole("listitem");
  await expect(order.nth(0)).toContainText("Maria Santos");
  await expect(order.nth(0)).toContainText("18,400 h");
  await expect(order.nth(1)).toContainText("David Kim");
});

test("overtime is paid as straight time only on the nurse's own agreement", async ({ browser }) => {
  test.setTimeout(120_000);
  // Priya Sharma (ICU RN): a far-off shift, then the open one 8 h after it ends.
  const [adminUser, priya, icu] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { email: ADMIN.email } }),
    prisma.user.findUniqueOrThrow({ where: { email: "worker5@staffly.com" } }),
    prisma.department.findUniqueOrThrow({ where: { code: "ICU" } }),
  ]);
  const base = Math.ceil(Date.now() / HOUR) * HOUR + 60 * 24 * HOUR;
  const shift = (startsAt: number, extra: { status: "OPEN" | "ASSIGNED"; assignedWorkerId?: string }) =>
    prisma.shift.create({
      data: {
        title: "E2E straight time",
        unit: "3A",
        departmentId: icu.id,
        roleNeeded: "Registered Nurse",
        location: "E2E",
        startsAt: new Date(startsAt),
        endsAt: new Date(startsAt + 8 * HOUR),
        createdById: adminUser.id,
        ...extra,
      },
    });
  created.push((await shift(base, { status: "ASSIGNED", assignedWorkerId: priya.id })).id);
  const open = await shift(base + 16 * HOUR, { status: "OPEN" });
  created.push(open.id);

  const nurse = await signIn(browser, "Staff", { email: priya.email, password: "worker123" });
  await nurse.goto(`/worker/shifts/${open.id}`);
  await nurse.getByRole("button", { name: "Bid for Shift" }).click();
  await nurse.getByRole("checkbox", { name: /I agree to work this shift at straight time/ }).check();
  await nurse.getByRole("button", { name: "Submit bid" }).click();
  await expect(nurse.getByText("Your bid was submitted")).toBeVisible();

  const admin = await signIn(browser, "Admin", ADMIN);
  await admin.goto(`/admin/shifts/${open.id}`);
  await expect(admin.getByText(/^Agreed to work this at straight time/)).toBeVisible();
  await admin.getByRole("button", { name: "Select" }).click();
  await expect(admin.getByRole("checkbox", { name: "Pay at straight time, as they agreed" })).toBeChecked();
  await admin.getByRole("button", { name: "Award anyway" }).click();

  await expect(admin.getByText("Paid at straight time by agreement")).toBeVisible();
  await expect(admin.getByText(/Paid at straight time instead of overtime \(8 h rest after .*Priya Sharma agreed to this on/)).toBeVisible();
});
