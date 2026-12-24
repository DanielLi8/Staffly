"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { Prisma, type Shift, type ShiftStatus } from "@prisma/client";
import { db } from "@/lib/db";
import { requireAuth } from "@/lib/auth";
import { SHIFT_MANAGER_ROLES, type Actor } from "@/lib/authz";
import { managesDepartment, requireManagedDepartment } from "@/lib/authz/managed-departments";
import { notifyWorkersOfAssignment, notifyWorkerOfCancellation, notifyWorkerOfTimeChange } from "@/lib/notifications";
import { generateShiftCode } from "@/lib/outreach/codes";
import { markCampaignFilled, startCalloutCampaign } from "@/lib/callout/campaign";
import { validateShiftTimes, SHIFT_TIME_MESSAGES, type ShiftFieldErrors } from "@/lib/shifts/validation";
import { formatShiftRange } from "@/lib/utils";
import { guardedTransaction, Rollback } from "@/lib/db-guard";
import { lockActiveAccount } from "@/lib/staff/active-account";
import { describeShiftConflict } from "@/lib/shifts/conflict";
import { canCancelShift } from "@/lib/shift-status";
import { confirmedWarningsNote, unconfirmedWarnings, type WorkloadIssue } from "@/lib/schedule-rules";
import { checkWorkload, lockSchedules, workloadShiftSelect } from "@/lib/shifts/workload";
import { awardPayNote } from "@/lib/shifts/award-pay";
import {
  addsHours,
  TIME_EDIT_MESSAGES,
  TIME_EDIT_NOTE_MAX,
  TIME_EDIT_REASONS,
  timeEditDetails,
  uncoveredHours,
  type Hours,
  type TimeEditReason,
} from "@/lib/shifts/time-edit";
import { SHIFT_ROLES, canonicalRoleLabel } from "@/lib/shifts/roles";

const createShiftSchema = z.object({
  unit: z.string().min(1, "Unit is required"),
  departmentId: z.string().min(1, "Department is required"),
  // Only the canonical positions, by plain name (src/lib/shifts/roles.ts):
  // anything else could never match a staff member's position, so nobody would
  // be paged. A legacy "(RN)" suffix is folded away first.
  roleNeeded: z
    .string()
    .transform(canonicalRoleLabel)
    .pipe(
      z
        .string()
        .min(1, "Role is required")
        .refine((v) => SHIFT_ROLES.includes(v), "Pick a role from the list")
    ),
  location: z.string().min(1, "Location is required"),
  startsAt: z.coerce.date({
    required_error: "Start time is required",
    invalid_type_error: "Enter a valid start date and time",
  }),
  endsAt: z.coerce.date({
    required_error: "End time is required",
    invalid_type_error: "Enter a valid end date and time",
  }),
  notes: z.string().optional(),
});

export type CreateShiftInput = z.infer<typeof createShiftSchema>;

/**
 * Validation is returned, never thrown. Next.js replaces a thrown server-action
 * error with an opaque "digest" message in production, so a routine bad input
 * would otherwise reach the scheduler looking like a crash.
 */
export interface CreateShiftFailure {
  ok: false;
  fieldErrors: ShiftFieldErrors;
  formError?: string;
}

function failure(fieldErrors: ShiftFieldErrors, formError?: string): CreateShiftFailure {
  return { ok: false, fieldErrors, formError };
}

/**
 * Create a shift with a unique short `smsCode` used by inbound SMS replies.
 * Retries on the (astronomically unlikely) unique-collision so posting is never
 * blocked by a code clash.
 */
async function createShiftWithUniqueCode(
  data: Omit<Prisma.ShiftUncheckedCreateInput, "smsCode">
) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      return await db.shift.create({
        data: { ...data, smsCode: generateShiftCode() },
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002" &&
        attempt < 4
      ) {
        continue;
      }
      throw err;
    }
  }
  // Unreachable: the loop either returns or throws.
  throw new Error("Could not allocate a unique shift code");
}

export async function createShift(rawInput: unknown): Promise<CreateShiftFailure> {
  const session = await requireAuth(...SHIFT_MANAGER_ROLES);
  const actor: Actor = { id: session.user.id, role: session.user.role };

  const parsed = createShiftSchema.safeParse(rawInput);
  if (!parsed.success) {
    const fieldErrors: ShiftFieldErrors = {};
    for (const issue of parsed.error.issues) {
      const field = issue.path[0];
      if (typeof field === "string" && !fieldErrors[field]) {
        fieldErrors[field] = issue.message;
      }
    }
    return failure(fieldErrors, "Please correct the highlighted fields.");
  }
  const data = parsed.data;

  const timeErrors = validateShiftTimes(data, new Date());
  if (Object.keys(timeErrors).length > 0) {
    return failure(timeErrors);
  }

  const dept = await db.department.findUnique({ where: { id: data.departmentId } });
  if (!dept || !(await managesDepartment(actor, dept.id))) return failure({ departmentId: "Department not found" });

  const title = `${dept.name} (${dept.code}) – ${data.roleNeeded}`;

  const shift = await createShiftWithUniqueCode({
    title,
    unit: data.unit,
    departmentId: data.departmentId,
    roleNeeded: data.roleNeeded,
    location: data.location,
    startsAt: data.startsAt,
    endsAt: data.endsAt,
    notes: data.notes,
    status: "OPEN",
    createdById: session.user.id,
  });

  await db.shiftActivity.create({
    data: {
      shiftId: shift.id,
      actorId: session.user.id,
      action: "SHIFT_CREATED",
      details: "Shift posted for callout coverage.",
    },
  });

  // Open the tiered callout cascade. Outreach is deliberately NOT sent here:
  // the campaign records when tier 1 falls due (~1 minute out) and Inngest's
  // durable timer sends it, so a shift pulled inside that window reaches nobody.
  await startCalloutCampaign(shift.id);

  revalidatePath("/admin/shifts");
  revalidatePath("/admin");
  redirect(`/admin/shifts/${shift.id}`);
}

export type AssignWorkerResult =
  | { ok: true }
  /**
   * `warnings` set: nothing was saved because the award would give the worker
   * a short turnaround or push their pay-period hours over the line, and the
   * admin had not confirmed exactly these warnings. Show them and resend with
   * their `key`s to award anyway.
   */
  | { ok: false; error: string; warnings?: WorkloadIssue[] };

type AwardRollback =
  | { kind: "SHIFT" }
  | { kind: "BID" }
  | { kind: "DEACTIVATED" }
  | { kind: "BLOCKED"; issues: WorkloadIssue[] }
  | { kind: "WARNINGS"; warnings: WorkloadIssue[] }
  | { kind: "NO_AGREEMENT" };

const confirmedWarningsSchema = z.array(z.string().max(1000)).max(20);

/**
 * Award a shift to one of its bidders.
 *
 * Race-safe by construction: the OPEN -> ASSIGNED write is conditional on the
 * shift still being OPEN and the chosen bid still being PENDING, inside one
 * transaction. Two admins awarding at once (or an award racing a withdrawal,
 * a cancel, or a late bid) therefore produce exactly one winner; the loser
 * rolls back and gets a typed failure naming what happened instead, e.g.
 * "This shift was just awarded to Maria Santos by James Okafor." Nobody is
 * notified until the winning transaction has committed.
 *
 * Rest and hours (`checkWorkload`): the worker's schedule is locked first, so
 * the check sees every other award to them that committed before this one. A
 * true overlap refuses the award. A short turnaround or passing the
 * pay-period overtime line refuses it only until the admin confirms those
 * exact warnings (`confirmedWarnings`, the warnings' keys); the confirmed
 * warnings go into the activity log and the worker's notification.
 *
 * Pay: an overtime award is paid as overtime unless `payAsStraightTime` is set
 * AND the worker agreed to straight time on their own bid. Either way the
 * outcome is stored on the bid (`awardedPayType`) and in the activity log.
 *
 * Failures are returned, never thrown: a thrown Server Action error renders as
 * an opaque digest in production (issue #7).
 */
export async function assignWorker(
  shiftId: string,
  workerId: string,
  confirmedWarnings: string[] = [],
  payAsStraightTime = false
): Promise<AssignWorkerResult> {
  const session = await requireAuth("ADMIN");
  const confirmed = confirmedWarningsSchema.safeParse(confirmedWarnings);
  if (!confirmed.success) return { ok: false, error: "Something went wrong. Refresh the page and try again." };

  const outcome = await guardedTransaction<
    { shift: Shift & { bids: { workerId: string }[] }; warnings: WorkloadIssue[]; payNotice: string },
    AwardRollback
  >(async (tx) => {
    await lockSchedules(tx, [workerId]);
    // Before the shift row (see lockActiveAccount): an award racing the
    // worker's deactivation either lands first, and deactivation then reopens
    // the shift, or finds them deactivated here.
    if (!(await lockActiveAccount(tx, workerId))) throw new Rollback<AwardRollback>({ kind: "DEACTIVATED" });

    const won = await tx.shift.updateMany({
      where: { id: shiftId, status: "OPEN" },
      data: { status: "ASSIGNED", assignedWorkerId: workerId, version: { increment: 1 } },
    });
    if (won.count !== 1) throw new Rollback<AwardRollback>({ kind: "SHIFT" });

    const picked = await tx.shiftBid.updateMany({
      where: { shiftId, workerId, status: "PENDING" },
      data: { status: "SELECTED" },
    });
    if (picked.count !== 1) throw new Rollback<AwardRollback>({ kind: "BID" });

    const worker = await tx.user.findUnique({ where: { id: workerId }, select: { name: true, position: true } });
    const target = await tx.shift.findUniqueOrThrow({ where: { id: shiftId }, select: workloadShiftSelect });
    const check = await checkWorkload(tx, target, { userId: workerId, position: worker?.position ?? null }, "AWARD");
    if (check.blocks.length > 0) throw new Rollback<AwardRollback>({ kind: "BLOCKED", issues: check.blocks });
    if (unconfirmedWarnings(check, confirmed.data).length > 0) {
      throw new Rollback<AwardRollback>({ kind: "WARNINGS", warnings: check.warnings });
    }

    // Overtime becomes straight time only on the worker's own recorded
    // agreement. Their bid row is locked by the update above, so it can't be
    // taken back between this read and the commit.
    const overtime = check.payType.payType === "OVERTIME";
    const { straightTimeAgreedAt } = await tx.shiftBid.findUniqueOrThrow({
      where: { shiftId_workerId: { shiftId, workerId } },
      select: { straightTimeAgreedAt: true },
    });
    const override = overtime && payAsStraightTime === true;
    if (override && !straightTimeAgreedAt) throw new Rollback<AwardRollback>({ kind: "NO_AGREEMENT" });
    const pay = awardPayNote({
      workerName: worker?.name ?? "The worker",
      payType: check.payType,
      agreedAt: override ? straightTimeAgreedAt : null,
    });
    await tx.shiftBid.update({
      where: { shiftId_workerId: { shiftId, workerId } },
      data: { awardedPayType: overtime && !override ? "OVERTIME" : "STRAIGHT" },
    });

    await tx.shiftBid.updateMany({
      where: { shiftId, workerId: { not: workerId } },
      data: { status: "NOT_SELECTED" },
    });
    await tx.shiftActivity.create({
      data: {
        shiftId,
        actorId: session.user.id,
        action: "WORKER_ASSIGNED",
        details: `Assigned to ${worker?.name ?? "a worker"}.${confirmedWarningsNote(check.warnings)} ${pay.activity}`,
      },
    });
    // Read back inside the transaction: the bidder set is exactly the one
    // this award closed out (a concurrent bid either landed before the
    // update above, and was marked NOT_SELECTED, or is refused by submitBid).
    const shift = await tx.shift.findUniqueOrThrow({
      where: { id: shiftId },
      include: { bids: { select: { workerId: true } } },
    });
    return { shift, warnings: check.warnings, payNotice: pay.notice };
  });

  if (!outcome.ok) {
    const failure = outcome.result;
    if (failure.kind === "DEACTIVATED") {
      const worker = await db.user.findUnique({ where: { id: workerId }, select: { name: true } });
      return { ok: false, error: `${worker?.name ?? "This worker"} was just deactivated, so they can't be awarded this shift.` };
    }
    if (failure.kind === "BID") {
      const worker = await db.user.findUnique({ where: { id: workerId }, select: { name: true } });
      return { ok: false, error: `${worker?.name ?? "This worker"} just withdrew their bid, so they can't be awarded this shift.` };
    }
    if (failure.kind === "NO_AGREEMENT") {
      const worker = await db.user.findUnique({ where: { id: workerId }, select: { name: true } });
      return {
        ok: false,
        error: `${worker?.name ?? "This worker"} hasn't agreed to work this shift at straight time, so it can only be awarded as overtime.`,
      };
    }
    if (failure.kind === "BLOCKED") {
      return { ok: false, error: `Can't award this shift: ${failure.issues.map((i) => i.message).join("; ")}.` };
    }
    if (failure.kind === "WARNINGS") {
      return { ok: false, error: "Check these warnings before awarding.", warnings: failure.warnings };
    }
    return { ok: false, error: await describeShiftConflict(shiftId) };
  }
  const { shift, warnings, payNotice } = outcome.value;

  // The shift is filled, so the cascade must stop widening immediately.
  await markCampaignFilled(shiftId, { actorId: session.user.id });

  await notifyWorkersOfAssignment({
    shift,
    selectedWorkerId: workerId,
    allBidderIds: shift.bids.map((b) => b.workerId),
    selectedWarnings: warnings.map((w) => w.message),
    selectedPayNotice: payNotice,
  });

  revalidatePath(`/admin/shifts/${shiftId}`);
  revalidatePath("/admin/shifts");
  revalidatePath("/admin");

  return { ok: true };
}

/** Statuses a shift can still be edited or cancelled in; see `canCancelShift`. */
const MUTABLE_STATUSES: ShiftStatus[] = ["OPEN", "ASSIGNED"];

/** How a refusal names a shift that is past editing. */
const TERMINAL_STATUS_WORDING: Partial<Record<ShiftStatus, string>> = {
  CANCELLED: "cancelled",
  CLOSED: "closed",
  SICK_CALL: "a sick call",
};

const editShiftTimeSchema = z.object({
  shiftId: z.string().min(1),
  startsAt: z.coerce.date({ invalid_type_error: "Enter a valid start date and time" }),
  endsAt: z.coerce.date({ invalid_type_error: "Enter a valid end date and time" }),
  /** `Shift.version` when the admin opened the editor. */
  expectedVersion: z.number().int(),
  /** Required when someone is on the shift. */
  reason: z.enum(TIME_EDIT_REASONS.map((r) => r.value) as [TimeEditReason, ...TimeEditReason[]]).optional(),
  note: z.string().trim().max(TIME_EDIT_NOTE_MAX).default(""),
  confirmedWarnings: confirmedWarningsSchema.default([]),
});

export interface EditShiftTimeFailure {
  ok: false;
  fieldErrors: ShiftFieldErrors;
  formError?: string;
  /**
   * Set: nothing was saved, because the longer hours give the person a short
   * rest or too many hours. Show them and resend with their `key`s.
   */
  warnings?: WorkloadIssue[];
}

export interface EditShiftTimeSuccess {
  ok: true;
  /** Hours the edit left with nobody on them, for `postUncoveredHours`. */
  uncovered: Hours[];
}

type EditRollback = { kind: "STALE" } | { kind: "BLOCKED" | "WARNINGS"; issues: WorkloadIssue[] };

/** Appended to a conflict message on the edit and cancel paths. */
const REVIEW_AND_RETRY = "Review the latest details and try again.";

/**
 * Only checks endsAt > startsAt, not the full validateShiftTimes rules: this
 * routinely edits a shift that is assigned or already under way, whose start
 * is legitimately in the past, so "start must be in the future" would wrongly
 * refuse a correction to it.
 *
 * Optimistic concurrency: the write only lands if `Shift.version` is still the
 * one the editor was opened on, so of two admins editing the same hours the
 * second is told who changed them, rather than silently overwriting them.
 *
 * With someone on the shift: a reason is required, longer hours go through the
 * same overlap/rest/hours check as an award, and the person is notified.
 */
export async function editShiftTime(
  rawInput: unknown
): Promise<EditShiftTimeFailure | EditShiftTimeSuccess> {
  const session = await requireAuth(...SHIFT_MANAGER_ROLES);
  const actor: Actor = { id: session.user.id, role: session.user.role };

  const parsed = editShiftTimeSchema.safeParse(rawInput);
  if (!parsed.success) {
    const fieldErrors: ShiftFieldErrors = {};
    for (const issue of parsed.error.issues) {
      const field = issue.path[0];
      if (typeof field === "string" && !fieldErrors[field]) {
        fieldErrors[field] = issue.message;
      }
    }
    return { ok: false, fieldErrors, formError: "Please correct the highlighted fields." };
  }
  const data = parsed.data;

  const shift = await db.shift.findUnique({ where: { id: data.shiftId } });
  if (!shift) throw new Error("Shift not found");
  await requireManagedDepartment(actor, shift.departmentId);

  const conflict = async (): Promise<EditShiftTimeFailure> => ({
    ok: false,
    fieldErrors: {},
    formError: `${await describeShiftConflict(shift.id)} ${REVIEW_AND_RETRY}`,
  });
  if (shift.version !== data.expectedVersion) return conflict();

  // A CANCELLED or CLOSED shift is a terminal state: the product rule is that the only way to
  // change a shift past that point is to create an entirely new request, not edit the old one.
  if (!MUTABLE_STATUSES.includes(shift.status)) {
    return {
      ok: false,
      fieldErrors: {},
      formError: `This shift is ${TERMINAL_STATUS_WORDING[shift.status] ?? "closed"} and can no longer be edited.`,
    };
  }

  if (data.endsAt <= data.startsAt) {
    return { ok: false, fieldErrors: { endsAt: SHIFT_TIME_MESSAGES.endBeforeStart } };
  }

  // The version check in the write means this is still who is on the shift then.
  const workerId = shift.assignedWorkerId;
  const { reason = null, note } = data;
  if (workerId) {
    if (data.startsAt.getTime() === shift.startsAt.getTime() && data.endsAt.getTime() === shift.endsAt.getTime()) {
      return { ok: false, fieldErrors: { endsAt: TIME_EDIT_MESSAGES.unchanged } };
    }
    if (!reason) return { ok: false, fieldErrors: { reason: TIME_EDIT_MESSAGES.reasonRequired } };
    if (reason === "OTHER" && !note) return { ok: false, fieldErrors: { note: TIME_EDIT_MESSAGES.noteRequired } };
  }

  const outcome = await guardedTransaction<void, EditRollback>(async (tx) => {
    if (workerId) await lockSchedules(tx, [workerId]);
    const won = await tx.shift.updateMany({
      where: { id: shift.id, version: data.expectedVersion, status: { in: MUTABLE_STATUSES } },
      data: { startsAt: data.startsAt, endsAt: data.endsAt, version: { increment: 1 } },
    });
    if (won.count !== 1) throw new Rollback<EditRollback>({ kind: "STALE" });

    let confirmed = "";
    if (workerId && addsHours(shift, data)) {
      const worker = await tx.user.findUnique({ where: { id: workerId }, select: { position: true } });
      const target = await tx.shift.findUniqueOrThrow({ where: { id: shift.id }, select: workloadShiftSelect });
      const check = await checkWorkload(tx, target, { userId: workerId, position: worker?.position ?? null }, "AWARD");
      if (check.blocks.length > 0) throw new Rollback<EditRollback>({ kind: "BLOCKED", issues: check.blocks });
      if (unconfirmedWarnings(check, data.confirmedWarnings).length > 0) {
        throw new Rollback<EditRollback>({ kind: "WARNINGS", issues: check.warnings });
      }
      confirmed = confirmedWarningsNote(check.warnings);
    }

    await tx.shiftActivity.create({
      data: {
        shiftId: shift.id,
        actorId: session.user.id,
        action: "SHIFT_TIME_EDITED",
        // `shift` was read at the expected version and every shift write bumps
        // it, so these are exactly the times this write replaced.
        details: `${timeEditDetails(shift, data, reason, note)}${confirmed}`,
      },
    });
  });
  if (!outcome.ok) {
    const failed = outcome.result;
    if (failed.kind === "STALE") return conflict();
    if (failed.kind === "WARNINGS") return { ok: false, fieldErrors: {}, warnings: failed.issues };
    const message = `Can't save these hours: ${failed.issues.map((i) => i.message).join("; ")}.`;
    return { ok: false, fieldErrors: { endsAt: message } };
  }

  if (workerId) await notifyWorkerOfTimeChange({ workerId, shift, before: shift, after: data });

  revalidatePath(`/admin/shifts/${shift.id}`);
  return { ok: true, uncovered: workerId ? uncoveredHours(shift, data, new Date()) : [] };
}

export type CancelShiftResult = { ok: true } | { ok: false; error: string };

/**
 * Cancel a shift the admin is looking at. Conditional on `Shift.version` being
 * the one their page rendered and on the shift still being cancellable
 * (`canCancelShift`), so a cancel can't resurrect over, or silently undo, an
 * award or edit another admin just made: the shift, the campaign stop and the
 * activity row commit together or not at all. The assignee to notify is read
 * from the row this cancel actually changed.
 */
export async function cancelShift(shiftId: string, expectedVersion: number): Promise<CancelShiftResult> {
  const session = await requireAuth(...SHIFT_MANAGER_ROLES);
  const actor: Actor = { id: session.user.id, role: session.user.role };

  // An ADMIN manages every unit, so only a manager needs the lookup.
  if (actor.role !== "ADMIN") {
    const target = await db.shift.findUnique({ where: { id: shiftId }, select: { departmentId: true } });
    if (!target) return { ok: false, error: "That shift no longer exists." };
    await requireManagedDepartment(actor, target.departmentId);
  }

  const outcome = await guardedTransaction<Shift, "STALE">(async (tx) => {
    const won = await tx.shift.updateMany({
      where: { id: shiftId, version: expectedVersion, status: { in: MUTABLE_STATUSES } },
      data: { status: "CANCELLED", version: { increment: 1 } },
    });
    if (won.count !== 1) throw new Rollback("STALE");
    await tx.shiftActivity.create({
      data: {
        shiftId,
        actorId: session.user.id,
        action: "SHIFT_CANCELLED",
        details: actor.role === "MANAGER" ? "Shift was cancelled by manager." : "Shift was cancelled by admin.",
      },
    });
    // A cancelled shift must not keep escalating. The campaign service allows
    // this even though the shift is no longer OPEN.
    await tx.calloutCampaign.updateMany({
      where: { shiftId, status: { in: ["RUNNING", "PAUSED"] } },
      data: { status: "CANCELLED", endedAt: new Date() },
    });
    return tx.shift.findUniqueOrThrow({ where: { id: shiftId } });
  });

  if (!outcome.ok) {
    const current = await db.shift.findUnique({ where: { id: shiftId }, select: { version: true, status: true } });
    if (current && current.version === expectedVersion && !canCancelShift(current.status)) {
      return { ok: false, error: `This shift is ${current.status === "CANCELLED" ? "already cancelled" : TERMINAL_STATUS_WORDING[current.status] ?? "closed"}.` };
    }
    return { ok: false, error: `${await describeShiftConflict(shiftId)} ${REVIEW_AND_RETRY}` };
  }
  const shift = outcome.value;

  if (shift.assignedWorkerId) {
    await notifyWorkerOfCancellation({ shift, workerId: shift.assignedWorkerId });
  }

  revalidatePath(`/admin/shifts/${shiftId}`);
  revalidatePath("/admin/shifts");
  revalidatePath("/admin");
  revalidatePath("/admin/schedule");
  return { ok: true };
}
