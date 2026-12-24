import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";

/** A scheduler writes down a phone call and finds it in the day's log and on the shift. */

const db = new PrismaClient();
const NOTE = `E2E call ${Date.now()}`;
let shiftId = "";

test.beforeAll(async () => {
  const admin = await db.user.findUniqueOrThrow({ where: { email: "admin@staffly.com" } });
  const department = await db.department.findUniqueOrThrow({ where: { code: "ER" } });
  const startsAt = new Date(Date.now() + 48 * 3_600_000);
  const shift = await db.shift.create({
    data: {
      title: "E2E daily log shift",
      unit: "4B",
      departmentId: department.id,
      roleNeeded: "Registered Nurse",
      location: "E2E",
      startsAt,
      endsAt: new Date(startsAt.getTime() + 8 * 3_600_000),
      createdById: admin.id,
    },
  });
  shiftId = shift.id;
});

test.afterAll(async () => {
  await db.phoneCall.deleteMany({ where: { note: NOTE } });
  await db.shift.delete({ where: { id: shiftId } });
  await db.$disconnect();
});

test("records a call and reads it back", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("radio", { name: "Admin" }).click();
  await page.fill('input[id="email"]', "admin@staffly.com");
  await page.fill('input[id="password"]', "admin123");
  await page.getByRole("button", { name: "Sign In to Portal" }).click();
  await page.waitForURL("**/admin**");

  await page.goto("/admin/daily-log");
  await page.getByRole("button", { name: "Record a call" }).click();
  const dialog = page.getByRole("dialog", { name: "Record a call" });
  await dialog.getByLabel("Who you called").fill("Maria San");
  await dialog.getByRole("button", { name: /Maria Santos/ }).click();
  await dialog.locator(`option[value="${shiftId}"]`).waitFor({ state: "attached" });
  await dialog.getByLabel("About which shift").selectOption(shiftId);
  await dialog.getByText("Left a message").click();
  await dialog.getByLabel(/^Note/).fill(NOTE);
  await dialog.getByRole("button", { name: "Save call" }).click();
  await expect(dialog).toBeHidden();

  const entry = page.getByRole("listitem").filter({ hasText: NOTE });
  await expect(entry).toContainText("Called Maria Santos");
  await expect(entry).toContainText(`Left a message. ${NOTE}`);

  await entry.getByRole("link").click();
  await page.waitForURL(`**/admin/shifts/${shiftId}`);
  await expect(page.getByText(new RegExp(`Called Maria Santos on .* Left a message\\. ${NOTE}`))).toBeVisible();
});
