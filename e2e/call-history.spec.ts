import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";

/** The admin looks back at a closed sick call: who was sick, who was contacted, how it ended. */

const db = new PrismaClient();
const NOTE = `E2E history ${Date.now()}`;
let shiftIds: string[] = [];
let sickCallId = "";

test.beforeAll(async () => {
  const admin = await db.user.findUniqueOrThrow({ where: { email: "admin@staffly.com" } });
  const sick = await db.user.findUniqueOrThrow({ where: { email: "worker1@staffly.com" } });
  const cover = await db.user.findUniqueOrThrow({ where: { email: "worker4@staffly.com" } });
  const department = await db.department.findUniqueOrThrow({ where: { code: "ER" } });
  const startsAt = new Date(Date.now() - 72 * 3_600_000);
  const shift = {
    title: "E2E history shift",
    unit: "4B",
    departmentId: department.id,
    roleNeeded: "Registered Nurse",
    location: "E2E",
    startsAt,
    endsAt: new Date(startsAt.getTime() + 8 * 3_600_000),
    createdById: admin.id,
  };
  const original = await db.shift.create({ data: { ...shift, status: "SICK_CALL" } });
  const covering = await db.shift.create({
    data: {
      ...shift,
      status: "ASSIGNED",
      assignedWorkerId: cover.id,
      campaign: { create: { status: "FILLED" } },
      outreachAttempts: { create: { userId: cover.id, tier: 1, channel: "IN_APP", status: "DELIVERED" } },
      bids: { create: { workerId: cover.id, status: "SELECTED" } },
    },
  });
  shiftIds = [original.id, covering.id];
  const sickCall = await db.sickCall.create({
    data: {
      shiftId: original.id,
      workerId: sick.id,
      recordedById: admin.id,
      note: NOTE,
      status: "COVER_POSTED",
      coverShiftId: covering.id,
    },
  });
  sickCallId = sickCall.id;
});

test.afterAll(async () => {
  await db.shift.deleteMany({ where: { id: { in: shiftIds } } });
  await db.$disconnect();
});

async function signIn(page: Page, portal: "Admin" | "Staff", email: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.getByRole("radio", { name: portal }).click();
  await page.fill('input[id="email"]', email);
  await page.fill('input[id="password"]', password);
  await page.getByRole("button", { name: "Sign In to Portal" }).click();
  await page.waitForURL(portal === "Admin" ? "**/admin**" : "**/worker**");
}

test("an admin finds a closed sick call and sees who was contacted", async ({ page }) => {
  await signIn(page, "Admin", "admin@staffly.com", "admin123");
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("link", { name: "Sick Call History" }).click();

  await page.getByRole("link", { name: "Sick calls", exact: true }).click();
  await page.waitForURL("**/admin/call-history?type=sick");
  await page.getByLabel("Staff name").fill("thomas");
  await page.getByRole("button", { name: "Search" }).click();
  await page.waitForURL(/name=thomas/);

  const row = page.locator(`a[href="/admin/call-history/${sickCallId}"]`);
  await expect(row).toContainText("Maria Santos called in sick");
  await expect(row).toContainText("1 contacted");
  await expect(row).toContainText("Covered by Thomas Nguyen");
  await row.click();

  await expect(page.getByRole("heading", { name: "Maria Santos called in sick" })).toBeVisible();
  await expect(page.getByText(NOTE)).toBeVisible();
  const contact = page.getByRole("row").filter({ hasText: "Thomas Nguyen" });
  await expect(contact).toContainText("App alert delivered");
  await expect(contact).toContainText("Bid, got the shift");
});

test("staff can't open the history", async ({ page }) => {
  await signIn(page, "Staff", "worker1@staffly.com", "worker123");
  await page.goto(`/admin/call-history/${sickCallId}`);
  await page.waitForURL(/\/worker/);
  await expect(page.getByText(NOTE)).toHaveCount(0);
});
