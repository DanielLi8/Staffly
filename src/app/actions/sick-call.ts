"use server";

/**
 * Sick calls, ADMIN-only. Two separate steps, on purpose:
 *
 * 1. `recordSickCall` takes the assigned worker off the shift (ASSIGNED ->
 *    SICK_CALL, assignee cleared, a `SickCall` row keeps who it was).
 * 2. The admin then decides: `openSickCallCover` posts a NEW cover shift
 *    through the normal callout cascade, or `leaveSickCallUncovered` closes the
 *    decision when the unit can run without the shift.
 *
 * Every write is conditional on the state it was decided from (see
 * "Concurrency guards" in AGENTS.md): of two admins acting at once exactly one
 * wins and the other is told what happened. Failures are returned, never
 * thrown, so they don't reach the admin as an opaque production digest.
 */
import { revalidatePath } from "next/cache";
import { Prisma, type Shift } from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireAuth } from "@/lib/auth";
import { guardedTransaction, Rollback } from "@/lib/db-guard";
import { generateShiftCode } from "@/lib/outreach/codes";
import { startCalloutCampaign } from "@/lib/callout/campaign";
import { describeShiftConflict } from "@/lib/shifts/conflict";
import { notifyWorkerOfSickCall } from "@/lib/notifications";
import { SICK_CALL_MESSAGES, SICK_CALL_NOTE_MAX, coverShiftWindow, sickCallBlockReason } from "@/lib/sick-call/rules";
import { formatShiftRange } from "@/lib/utils";

export type SickCallActionResult = { ok: true } | { ok: false; error: string };
export type OpenSickCallCoverResult = { ok: true; coverShiftId: string } | { ok: false; error: string };

const recordSchema = z.object({
  shiftId: z.string().min(1),
  /** `Shift.version` the admin's page rendered. */
  expectedVersion: z.number().int(),
  note: z.string().trim().max(SICK_CALL_NOTE_MAX, `Keep the note under ${SICK_CALL_NOTE_MAX} characters.`).optional(),
});

function revalidateShiftViews(...shiftIds: string[]) {
  for (const id of shiftIds) revalidatePath(`/admin/shifts/${id}`);
  revalidatePath("/admin/shifts");
  revalidatePath("/admin");
  revalidatePath("/admin/schedule");
}

/**
 * Record that the assigned worker called in sick. The worker comes off the
 * shift and is told in-app; any swap or giveaway request still pending on the
 * shift is cancelled, since it can no longer be honoured. No callout is posted
 * here - that is the admin's next, separate decision.
 */
export async function recordSickCall(rawInput: unknown): Promise<SickCallActionResult> {
  const session = await requireAuth("ADMIN");

  const parsed = recordSchema.safeParse(rawInput);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid sick call." };
  const { shiftId, expectedVersion } = parsed.data;
  const note = parsed.data.note || null;

  const shift = await db.shift.findUnique({
    where: { id: shiftId },
    include: { assignedWorker: { select: { id: true, name: true } } },
  });
  if (!shift) return { ok: false, error: "This shift no longer exists." };
  if (shift.version !== expectedVersion) {
    return { ok: false, error: `${await describeShiftConflict(shiftId)} Review the latest details and try again.` };
  }
  const now = new Date();
  const blocked = sickCallBlockReason(shift, now);
  if (blocked) return { ok: false, error: blocked };
  const worker = shift.assignedWorker!;

  const outcome = await guardedTransaction<Shift, "STALE">(async (tx) => {
    const won = await tx.shift.updateMany({
      where: {
        id: shiftId,
        version: expectedVersion,
        status: "ASSIGNED",
        assignedWorkerId: worker.id,
        endsAt: { gt: now },
      },
      data: { status: "SICK_CALL", assignedWorkerId: null, version: { increment: 1 } },
    });
    if (won.count !== 1) throw new Rollback("STALE");
    await tx.sickCall.create({
      data: { shiftId, workerId: worker.id, recordedById: session.user.id, note },
    });
    await tx.shiftSwapRequest.updateMany({
      where: {
        OR: [{ giveShiftId: shiftId }, { receiveShiftId: shiftId }],
        status: { in: ["PENDING_ACCEPT", "PENDING_APPROVAL"] },
      },
      data: { status: "CANCELLED" },
    });
    await tx.shiftActivity.create({
      data: {
        shiftId,
        actorId: session.user.id,
        action: "SICK_CALL_RECORDED",
        details: note ? `${worker.name} called in sick. Note: ${note}` : `${worker.name} called in sick.`,
      },
    });
    return tx.shift.findUniqueOrThrow({ where: { id: shiftId } });
  });

  if (!outcome.ok) {
    return { ok: false, error: `${await describeShiftConflict(shiftId)} Review the latest details and try again.` };
  }

  await notifyWorkerOfSickCall({ shift: outcome.value, workerId: worker.id });
  revalidateShiftViews(shiftId);
  revalidatePath("/worker/schedule");
  return { ok: true };
}

const decisionSchema = z.object({ sickCallId: z.string().min(1) });

/** Tell the admin who lost a decision race what the other admin decided. */
async function describeSickCallDecision(sickCallId: string): Promise<string> {
  const sickCall = await db.sickCall.findUnique({
    where: { id: sickCallId },
    select: { status: true, decidedBy: { select: { name: true } } },
  });
  if (!sickCall) return "This sick call no longer exists.";
  const who = sickCall.decidedBy ? ` by ${sickCall.decidedBy.name}` : "";
  if (sickCall.status === "COVER_POSTED") return `A cover callout was just posted${who}.`;
  if (sickCall.status === "LEFT_UNCOVERED") return `This sick call was just left uncovered${who}.`;
  return "This sick call was just changed by someone else.";
}

/** A Postgres unique violation on `Shift.smsCode` - the only retryable clash here. */
function isSmsCodeClash(err: unknown): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== "P2002") return false;
  const target = err.meta?.target;
  return Array.isArray(target) ? target.includes("smsCode") : String(target ?? "").includes("smsCode");
}

/**
 * Post a cover callout for a sick call: a new OPEN shift with the original's
 * department, role, unit and location, then the normal tiered cascade on it.
 * The sick worker is never contacted about their own cover (see
 * `loadTierRecipients` in src/lib/callout/campaign.ts).
 *
 * Claiming the decision and creating the cover shift commit together, so a
 * double click or a second admin can never post two covers.
 */
export async function openSickCallCover(rawInput: unknown): Promise<OpenSickCallCoverResult> {
  const session = await requireAuth("ADMIN");
  const parsed = decisionSchema.safeParse(rawInput);
  if (!parsed.success) return { ok: false, error: "Invalid sick call." };
  const { sickCallId } = parsed.data;

  const sickCall = await db.sickCall.findUnique({
    where: { id: sickCallId },
    include: { shift: true, worker: { select: { name: true } } },
  });
  if (!sickCall) return { ok: false, error: "This sick call no longer exists." };
  if (sickCall.status !== "PENDING") return { ok: false, error: await describeSickCallDecision(sickCallId) };

  const original = sickCall.shift;
  const window = coverShiftWindow(original, new Date());
  if (!window) return { ok: false, error: SICK_CALL_MESSAGES.tooLateToCover };

  // A shift-code clash aborts the whole transaction (Postgres can't continue
  // one after an error), so the retry wraps the transaction, not the insert.
  for (let attempt = 0; ; attempt++) {
    try {
      const outcome = await guardedTransaction<Shift, "DECIDED">(async (tx) => {
        const claimed = await tx.sickCall.updateMany({
          where: { id: sickCallId, status: "PENDING" },
          data: { status: "COVER_POSTED", decidedById: session.user.id, decidedAt: new Date() },
        });
        if (claimed.count !== 1) throw new Rollback("DECIDED");

        const cover = await tx.shift.create({
          data: {
            title: original.title,
            unit: original.unit,
            departmentId: original.departmentId,
            roleNeeded: original.roleNeeded,
            location: original.location,
            startsAt: window.startsAt,
            endsAt: window.endsAt,
            notes: original.notes,
            status: "OPEN",
            createdById: session.user.id,
            hospitalId: original.hospitalId,
            smsCode: generateShiftCode(),
          },
        });
        await tx.sickCall.update({ where: { id: sickCallId }, data: { coverShiftId: cover.id } });
        await tx.shiftActivity.createMany({
          data: [
            {
              shiftId: cover.id,
              actorId: session.user.id,
              action: "SHIFT_CREATED",
              details: `Posted to cover ${sickCall.worker.name}'s sick call (${formatShiftRange(window.startsAt, window.endsAt)}).`,
            },
            {
              shiftId: original.id,
              actorId: session.user.id,
              action: "SICK_CALL_COVER_POSTED",
              details: `Cover callout posted for ${formatShiftRange(window.startsAt, window.endsAt)}.`,
            },
          ],
        });
        return cover;
      });

      if (!outcome.ok) return { ok: false, error: await describeSickCallDecision(sickCallId) };
      const cover = outcome.value;

      // Same as posting a shift by hand: outreach waits out the posting delay.
      await startCalloutCampaign(cover.id);
      revalidateShiftViews(original.id, cover.id);
      return { ok: true, coverShiftId: cover.id };
    } catch (err) {
      if (attempt < 4 && isSmsCodeClash(err)) continue;
      throw err;
    }
  }
}

/** Record that the unit will run without this shift: no callout is posted. */
export async function leaveSickCallUncovered(rawInput: unknown): Promise<SickCallActionResult> {
  const session = await requireAuth("ADMIN");
  const parsed = decisionSchema.safeParse(rawInput);
  if (!parsed.success) return { ok: false, error: "Invalid sick call." };
  const { sickCallId } = parsed.data;

  const outcome = await guardedTransaction<string, "DECIDED">(async (tx) => {
    const claimed = await tx.sickCall.updateMany({
      where: { id: sickCallId, status: "PENDING" },
      data: { status: "LEFT_UNCOVERED", decidedById: session.user.id, decidedAt: new Date() },
    });
    if (claimed.count !== 1) throw new Rollback("DECIDED");
    const { shiftId } = await tx.sickCall.findUniqueOrThrow({ where: { id: sickCallId }, select: { shiftId: true } });
    await tx.shiftActivity.create({
      data: {
        shiftId,
        actorId: session.user.id,
        action: "SICK_CALL_LEFT_UNCOVERED",
        details: "Left uncovered - no callout posted.",
      },
    });
    return shiftId;
  });

  if (!outcome.ok) return { ok: false, error: await describeSickCallDecision(sickCallId) };
  revalidateShiftViews(outcome.value);
  return { ok: true };
}
