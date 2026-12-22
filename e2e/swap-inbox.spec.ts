import { test, expect, type Browser, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";

/**
 * A manager denies a giveaway from the inbox: a reason is required, the person
 * who asked reads it in their notifications, and the Decided tab keeps it.
 */

const HOUR = 60 * 60 * 1000;
const REASON = "Two nurses are already away that day, so the ER would be below its minimum. Please ask again for the week after.";

async function signIn(browser: Browser, portal: "Admin" | "Staff", email: string, password: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto("/login");
  await page.getByRole("radio", { name: portal }).click();
  await page.fill('input[id="email"]', email);
  await page.fill('input[id="password"]', password);
  await page.getByRole("button", { name: "Sign In to Portal" }).click();
  await page.waitForURL(portal === "Admin" ? "**/admin**" : "**/worker**");
  return page;
}

test.describe("Shift swap inbox", () => {
  const prisma = new PrismaClient();
  let shiftId: string | undefined;
  let since: Date;

  test.afterAll(async () => {
    if (shiftId) {
      await prisma.notification.deleteMany({ where: { type: "SWAP_DENIED", createdAt: { gte: since } } });
      await prisma.shift.delete({ where: { id: shiftId } }); // cascades to the request
    }
    await prisma.$disconnect();
  });

  test("denying asks for a reason and passes it on", async ({ browser }) => {
    test.setTimeout(120_000);
    since = new Date();

    const [admin, maria, david, er] = await Promise.all([
      prisma.user.findUniqueOrThrow({ where: { email: "admin@staffly.com" } }),
      prisma.user.findUniqueOrThrow({ where: { email: "worker1@staffly.com" } }),
      prisma.user.findUniqueOrThrow({ where: { email: "worker2@staffly.com" } }),
      prisma.department.findUniqueOrThrow({ where: { code: "ER" } }),
    ]);
    const startsAt = new Date(Date.now() + 75 * 24 * HOUR);
    const shift = await prisma.shift.create({
      data: {
        title: "Emergency Department (ER) – Registered Nurse",
        unit: "4B",
        departmentId: er.id,
        roleNeeded: "Registered Nurse",
        location: "E2E swap inbox",
        startsAt,
        endsAt: new Date(startsAt.getTime() + 12 * HOUR),
        status: "ASSIGNED",
        assignedWorkerId: maria.id,
        createdById: admin.id,
      },
    });
    shiftId = shift.id;
    await prisma.shiftSwapRequest.create({
      data: {
        requesterId: maria.id,
        targetUserId: david.id,
        giveShiftId: shift.id,
        kind: "GIVEAWAY",
        status: "PENDING_APPROVAL",
        respondedAt: new Date(),
      },
    });

    const page = await signIn(browser, "Admin", "admin@staffly.com", "admin123");
    await page.getByRole("link", { name: /to decide/ }).click();
    await page.waitForURL("**/admin/shift-swaps");
    const card = page.getByText("Shift Giveaway: Maria Santos → David Kim");
    await expect(card).toBeVisible();

    await page.getByRole("button", { name: "Deny", exact: true }).click();
    await page.getByRole("button", { name: "Deny request" }).click();
    await expect(page.getByText("Give a reason for denying this request.")).toBeVisible();
    await page.getByLabel("Reason for denying").fill(REASON);
    await page.getByRole("button", { name: "Deny request" }).click();
    await expect(card).toBeHidden();

    await page.getByRole("link", { name: "Decided" }).click();
    await expect(page.getByText(`Reason: ${REASON}`)).toBeVisible();
    expect((await prisma.shift.findUniqueOrThrow({ where: { id: shift.id } })).assignedWorkerId).toBe(maria.id);

    const worker = await signIn(browser, "Staff", "worker1@staffly.com", "worker123");
    await worker.getByRole("button", { name: /notifications/i }).click();
    await expect(worker.getByText(`Reason: ${REASON}`)).toBeVisible();
  });
});
