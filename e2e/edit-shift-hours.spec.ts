import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";

/** A nurse leaves early: the scheduler shortens the shift, says why, and posts what's left. */

const db = new PrismaClient();
let shiftId = "";

test.beforeAll(async () => {
  const admin = await db.user.findUniqueOrThrow({ where: { email: "admin@staffly.com" } });
  const nurse = await db.user.findUniqueOrThrow({ where: { email: "worker1@staffly.com" } });
  const department = await db.department.findUniqueOrThrow({ where: { code: "ER" } });
  const hour = 3_600_000;
  const startsAt = new Date(Math.floor(Date.now() / hour) * hour + 30 * 24 * hour);
  const shift = await db.shift.create({
    data: {
      title: "E2E edit hours shift",
      unit: "4B",
      departmentId: department.id,
      roleNeeded: "Registered Nurse",
      location: "E2E",
      startsAt,
      endsAt: new Date(startsAt.getTime() + 8 * hour),
      status: "ASSIGNED",
      assignedWorkerId: nurse.id,
      createdById: admin.id,
    },
  });
  shiftId = shift.id;
});

test.afterAll(async () => {
  const covers = await db.shift.findMany({ where: { coversHoursOfId: shiftId }, select: { id: true } });
  const ids = [shiftId, ...covers.map((c) => c.id)];
  await db.notification.deleteMany({ where: { shiftId: { in: ids } } });
  await db.shift.deleteMany({ where: { id: { in: ids } } });
  await db.$disconnect();
});

test("shortens a shift and posts the uncovered hours", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("radio", { name: "Admin" }).click();
  await page.fill('input[id="email"]', "admin@staffly.com");
  await page.fill('input[id="password"]', "admin123");
  await page.getByRole("button", { name: "Sign In to Portal" }).click();
  await page.waitForURL("**/admin**");

  await page.goto(`/admin/shifts/${shiftId}`);
  await page.getByRole("button", { name: "Edit shift hours" }).click();
  const editor = page.getByRole("dialog", { name: "Edit shift hours" });
  // The start plus three hours, in the browser's own clock like the form.
  const { date, time } = await page.evaluate(
    ([d, t]) => {
      const start = new Date(`${d} ${t}`);
      const end = new Date(start.getTime() + 3 * 3_600_000);
      const pad = (n: number) => String(n).padStart(2, "0");
      return {
        date: `${end.getFullYear()}-${pad(end.getMonth() + 1)}-${pad(end.getDate())}`,
        time: `${pad(end.getHours())}:${pad(end.getMinutes())}`,
      };
    },
    [
      await editor.locator("#edit-startsAt-date").inputValue(),
      (await editor.getByLabel("Start time").inputValue()).replace(/\u202f/g, " "),
    ]
  );
  await editor.locator("#edit-endsAt-date").fill(date);
  await editor.getByLabel("End time").fill(time);
  await editor.getByLabel("Reason").selectOption("Left early");
  await editor.getByRole("button", { name: "Save" }).click();

  const offer = page.getByRole("dialog", { name: "Hours saved. Post what's left?" });
  await offer.getByRole("button", { name: "Post as a new shift" }).click();
  await expect(offer).toBeHidden();
  await expect(page.getByText(/Reason: Left early/)).toBeVisible();

  await page.getByRole("link", { name: "View that shift" }).click();
  await expect(page.getByText("Covering hours taken off Maria Santos's shift.")).toBeVisible();
});
