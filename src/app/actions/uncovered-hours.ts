"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireAuth } from "@/lib/auth";
import { SHIFT_MANAGER_ROLES } from "@/lib/authz";
import { requireManagedDepartment } from "@/lib/authz/managed-departments";
import { startCalloutCampaign } from "@/lib/callout/campaign";
import { guardedTransaction, Rollback } from "@/lib/db-guard";
import { generateShiftCode } from "@/lib/outreach/codes";
import { isSmsCodeClash } from "@/lib/shifts/sms-code-clash";
import { formatShiftRange } from "@/lib/utils";

export type PostUncoveredHoursResult = { ok: true; shiftId: string } | { ok: false; error: string };

const schema = z.object({
  shiftId: z.string().min(1),
  startsAt: z.coerce.date(),
  endsAt: z.coerce.date(),
});

/** How far from the shift the hours it dropped can be. */
const NEARBY_MS = 24 * 3_600_000;

/**
 * Post the hours an edit took off an assigned shift as a NEW open shift, with
 * the same unit and role, through the normal callout. The original keeps the
 * person on it; the new shift points back at it (`coversHoursOfId`), which is
 * also what keeps that person out of the callout.
 *
 * The original shift's row is locked first, so two schedulers posting the same
 * hours at once make one shift, not two.
 */
export async function postUncoveredHours(rawInput: unknown): Promise<PostUncoveredHoursResult> {
  const session = await requireAuth(...SHIFT_MANAGER_ROLES);
  const parsed = schema.safeParse(rawInput);
  if (!parsed.success) return { ok: false, error: "Something went wrong. Refresh the page and try again." };
  const { shiftId, startsAt, endsAt } = parsed.data;

  const original = await db.shift.findUnique({
    where: { id: shiftId },
    include: { assignedWorker: { select: { name: true } } },
  });
  if (!original) return { ok: false, error: "That shift no longer exists." };
  await requireManagedDepartment({ id: session.user.id, role: session.user.role }, original.departmentId);

  const now = new Date();
  if (endsAt <= startsAt || endsAt <= now) return { ok: false, error: "Those hours are already over." };
  const hours = formatShiftRange(startsAt, endsAt);

  // A code clash aborts the whole transaction, so the retry wraps it.
  for (let attempt = 0; ; attempt++) {
    try {
      const outcome = await guardedTransaction<string, string>(async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "Shift" WHERE "id" = ${shiftId} FOR UPDATE`;
        const current = await tx.shift.findUniqueOrThrow({
          where: { id: shiftId },
          select: { status: true, startsAt: true, endsAt: true },
        });
        const beside =
          (endsAt <= current.startsAt && current.startsAt.getTime() - endsAt.getTime() <= NEARBY_MS) ||
          (startsAt >= current.endsAt && startsAt.getTime() - current.endsAt.getTime() <= NEARBY_MS);
        if (current.status !== "ASSIGNED" || !beside || endsAt.getTime() - startsAt.getTime() > NEARBY_MS) {
          throw new Rollback("This shift just changed. Review the latest hours and try again.");
        }
        const posted = await tx.shift.findFirst({
          where: {
            coversHoursOfId: shiftId,
            status: { not: "CANCELLED" },
            startsAt: { lt: endsAt },
            endsAt: { gt: startsAt },
          },
          select: { createdBy: { select: { name: true } } },
        });
        if (posted) throw new Rollback(`These hours were already posted by ${posted.createdBy.name}.`);

        const cover = await tx.shift.create({
          data: {
            title: original.title,
            unit: original.unit,
            departmentId: original.departmentId,
            roleNeeded: original.roleNeeded,
            location: original.location,
            notes: original.notes,
            hospitalId: original.hospitalId,
            startsAt,
            endsAt,
            status: "OPEN",
            createdById: session.user.id,
            smsCode: generateShiftCode(),
            coversHoursOfId: shiftId,
          },
          select: { id: true },
        });
        await tx.shiftActivity.createMany({
          data: [
            {
              shiftId: cover.id,
              actorId: session.user.id,
              action: "SHIFT_CREATED",
              details: `Posted to cover the hours left from ${original.assignedWorker?.name ?? "another"}'s shift (${hours}).`,
            },
            {
              shiftId,
              actorId: session.user.id,
              action: "UNCOVERED_HOURS_POSTED",
              details: `Posted ${hours} as a new open shift.`,
            },
          ],
        });
        return cover.id;
      });
      if (!outcome.ok) return { ok: false, error: outcome.result };

      await startCalloutCampaign(outcome.value);
      for (const id of [shiftId, outcome.value]) revalidatePath(`/admin/shifts/${id}`);
      revalidatePath("/admin/shifts");
      revalidatePath("/admin");
      return { ok: true, shiftId: outcome.value };
    } catch (err) {
      if (attempt < 4 && isSmsCodeClash(err)) continue;
      throw err;
    }
  }
}
