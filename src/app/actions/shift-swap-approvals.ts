"use server";

/**
 * Approve/deny for Shift Swap / Giveaway: a staffing scheduler (ADMIN) for any
 * unit, a MANAGER for the units they manage (`managedSwapWhere`). Approving is the ONLY
 * point in the whole pipeline where `Shift.assignedWorkerId` actually
 * changes - both shifts trade owners for a SWAP, in one guarded transaction
 * with a `ShiftActivity` row per shift, like `assignWorker`/`cancelShift` in
 * `src/app/actions/shifts.ts`. Denying is terminal and never touches a `Shift`
 * row.
 */
import { revalidatePath } from "next/cache";
import type { ShiftSwapStatus } from "@prisma/client";
import { db } from "@/lib/db";
import { guardedTransaction, Rollback } from "@/lib/db-guard";
import { lockActiveAccount } from "@/lib/staff/active-account";
import { requireActor } from "@/lib/auth";
import { managedSwapWhere, SHIFT_MANAGER_ROLES, type Actor } from "@/lib/authz";
import { hospitalDateTime } from "@/lib/timezone";
import { notifyPartiesOfShiftSwapDecision } from "@/lib/notifications";
import { SWAP_REASSIGNED_ACTION, buildSwapReassignmentDetails, firstName } from "@/lib/shift-swap/audit";
import { disciplineMismatch } from "@/lib/shift-swap/discipline";
import { checkDenialReason } from "@/lib/shift-swap/denial-reason";
import type { ShiftSwapKind } from "@/features/shift-swap/types";
import { confirmedWarningsNote, personWarningKey, type WorkloadCheck } from "@/lib/schedule-rules";
import { checkWorkload, lockSchedules, workloadShiftSelect, type WorkloadShift } from "@/lib/shifts/workload";

export interface PendingShiftSwapApproval {
  id: string;
  kind: ShiftSwapKind;
  requesterName: string;
  targetName: string;
  respondedAt: Date | null;
  giveShift: { startsAt: Date; endsAt: Date; departmentName: string; roleNeeded: string };
  receiveShift: { startsAt: Date; endsAt: Date } | null;
  /**
   * Rest and hours for each person who would RECEIVE a shift if approved: the
   * colleague (both kinds) and, for a SWAP, the requester too. Each is judged
   * on their schedule after the exchange, without the shift they give up.
   */
  receivers: SwapReceiverWorkload[];
  /** Set when the two people are in different disciplines: it can only be denied. */
  disciplineMismatch: string | null;
}

export interface SwapReceiverWorkload {
  userId: string;
  name: string;
  check: WorkloadCheck;
}

/** One shift changing hands in an approved request, and who receives it. */
interface SwapMove {
  shiftId: string;
  from: string;
  to: string;
  toName: string;
  toPosition: string | null;
}

function swapMoves(request: {
  kind: ShiftSwapKind;
  giveShiftId: string;
  receiveShiftId: string | null;
  requester: { id: string; name: string; position: string | null };
  targetUser: { id: string; name: string; position: string | null };
}): SwapMove[] {
  const { requester, targetUser } = request;
  const moves: SwapMove[] = [
    { shiftId: request.giveShiftId, from: requester.id, to: targetUser.id, toName: targetUser.name, toPosition: targetUser.position },
  ];
  if (request.kind === "SWAP" && request.receiveShiftId) {
    moves.push({
      shiftId: request.receiveShiftId,
      from: targetUser.id,
      to: requester.id,
      toName: requester.name,
      toPosition: requester.position,
    });
  }
  return moves;
}

/** Requests the colleague has accepted and that now await a manager's decision. */
export async function listPendingShiftSwapApprovals(): Promise<PendingShiftSwapApproval[]> {
  const actor = await requireActor(...SHIFT_MANAGER_ROLES);

  const requests = await db.shiftSwapRequest.findMany({
    where: { AND: [managedSwapWhere(actor), { status: "PENDING_APPROVAL" }] },
    include: {
      requester: { select: { id: true, name: true, position: true } },
      targetUser: { select: { id: true, name: true, position: true } },
      giveShift: { select: { ...workloadShiftSelect, department: { select: { name: true } } } },
      receiveShift: { select: workloadShiftSelect },
    },
    orderBy: { respondedAt: "asc" },
  });

  const now = new Date();
  return Promise.all(
    requests.map(async (r) => {
      const shifts = new Map<string, WorkloadShift>([[r.giveShift.id, r.giveShift]]);
      if (r.receiveShift) shifts.set(r.receiveShift.id, r.receiveShift);
      // Preview of the schedule after the exchange: each receiver without the shift they give up.
      const moves = swapMoves(r);
      const receivers = await Promise.all(
        moves.map(async (move) => ({
          userId: move.to,
          name: move.toName,
          check: await checkWorkload(
            db,
            shifts.get(move.shiftId)!,
            {
              userId: move.to,
              position: move.toPosition,
              withoutShiftIds: moves.filter((m) => m.from === move.to).map((m) => m.shiftId),
            },
            "POST_PUBLISH_OVERRIDE",
            now
          ),
        }))
      );
      return {
        id: r.id,
        kind: r.kind,
        requesterName: r.requester.name,
        targetName: r.targetUser.name,
        respondedAt: r.respondedAt,
        giveShift: {
          startsAt: r.giveShift.startsAt,
          endsAt: r.giveShift.endsAt,
          departmentName: r.giveShift.department.name,
          roleNeeded: r.giveShift.roleNeeded,
        },
        receiveShift: r.receiveShift ? { startsAt: r.receiveShift.startsAt, endsAt: r.receiveShift.endsAt } : null,
        receivers,
        disciplineMismatch: disciplineMismatch(r.requester, r.targetUser),
      };
    })
  );
}

/** How many past decisions the inbox shows. */
const DECIDED_LIMIT = 50;

export interface DecidedShiftSwap {
  id: string;
  kind: ShiftSwapKind;
  requesterName: string;
  targetName: string;
  approved: boolean;
  decidedByName: string | null;
  decidedAt: Date | null;
  denialReason: string | null;
  giveShift: { startsAt: Date; endsAt: Date; departmentName: string; roleNeeded: string };
  receiveShift: { startsAt: Date; endsAt: Date } | null;
}

/** The latest requests a manager approved or denied, newest decision first. */
export async function listDecidedShiftSwaps(): Promise<DecidedShiftSwap[]> {
  const actor = await requireActor(...SHIFT_MANAGER_ROLES);

  const requests = await db.shiftSwapRequest.findMany({
    // approvedAt is set only by a manager's decision, on both outcomes.
    where: { AND: [managedSwapWhere(actor), { status: { in: ["APPROVED", "DENIED"] }, approvedAt: { not: null } }] },
    include: {
      requester: { select: { name: true } },
      targetUser: { select: { name: true } },
      approvedBy: { select: { name: true } },
      giveShift: { select: { startsAt: true, endsAt: true, roleNeeded: true, department: { select: { name: true } } } },
      receiveShift: { select: { startsAt: true, endsAt: true } },
    },
    orderBy: { approvedAt: "desc" },
    take: DECIDED_LIMIT,
  });

  return requests.map((r) => ({
    id: r.id,
    kind: r.kind,
    requesterName: r.requester.name,
    targetName: r.targetUser.name,
    approved: r.status === "APPROVED",
    decidedByName: r.approvedBy?.name ?? null,
    decidedAt: r.approvedAt,
    denialReason: r.denialReason,
    giveShift: {
      startsAt: r.giveShift.startsAt,
      endsAt: r.giveShift.endsAt,
      departmentName: r.giveShift.department.name,
      roleNeeded: r.giveShift.roleNeeded,
    },
    receiveShift: r.receiveShift,
  }));
}

export type SwapApprovalResult =
  | { ok: true }
  /**
   * `receivers` set: nothing was saved because a receiver's rest or hours
   * warnings were not all confirmed (or changed since the page loaded). Show
   * them and resend with their `personWarningKey`s to approve anyway.
   */
  | { ok: false; error: string; receivers?: SwapReceiverWorkload[] };

const DECIDED_STATUS_WORD: Partial<Record<ShiftSwapStatus, string>> = {
  APPROVED: "approved",
  DENIED: "denied",
  CANCELLED: "withdrawn",
};

/**
 * Why a request is no longer awaiting approval, naming the admin who decided
 * it when another admin just did.
 */
async function describeDecidedRequest(requestId: string): Promise<string> {
  const request = await db.shiftSwapRequest.findUnique({
    where: { id: requestId },
    select: { status: true, approvedBy: { select: { name: true } } },
  });
  if (!request) return "Request not found.";
  const word = DECIDED_STATUS_WORD[request.status];
  if (!word) return "This request is no longer awaiting approval.";
  const by = request.approvedBy && request.status !== "CANCELLED" ? ` by ${request.approvedBy.name}` : "";
  return `This request was just ${word}${by}.`;
}

async function loadPendingApproval(actor: Actor, requestId: string) {
  // A request from a unit the manager doesn't manage reads as not found.
  const request = await db.shiftSwapRequest.findFirst({
    where: { AND: [{ id: requestId }, managedSwapWhere(actor)] },
    include: {
      giveShift: true,
      receiveShift: true,
      requester: { select: { id: true, name: true, position: true } },
      targetUser: { select: { id: true, name: true, position: true } },
    },
  });

  if (!request) return { request: null, error: "Request not found." } as const;
  if (request.status !== "PENDING_APPROVAL") {
    return { request: null, error: await describeDecidedRequest(requestId) } as const;
  }
  return { request, error: null } as const;
}

type ApprovalRollback =
  | "DECIDED"
  | "GIVE_SHIFT"
  | "RECEIVE_SHIFT"
  | { blocked: string[] }
  | { warnings: SwapReceiverWorkload[] };

const SHIFT_GONE_MESSAGE: Record<"GIVE_SHIFT" | "RECEIVE_SHIFT", string> = {
  GIVE_SHIFT: "The give shift is no longer valid for this request.",
  RECEIVE_SHIFT: "The receive shift is no longer valid for this request.",
};

/**
 * The only mutation of `Shift.assignedWorkerId` in the whole pipeline.
 *
 * Everything is decided INSIDE one transaction by conditional writes, not by
 * the pre-check above it: the request only moves PENDING_APPROVAL -> APPROVED
 * if it is still pending (so approve racing deny, or a double click, has one
 * winner), and each shift only changes hands if it is still ASSIGNED to the
 * person giving it up (so two approvals moving the same shift, or an approval
 * racing a cancel or edit, have one winner). Shifts are written in id order so
 * two swaps touching the same pair of shifts can't deadlock. Any miss rolls the
 * whole approval back and the loser is told what happened.
 *
 * Rest and hours: both people's schedules are locked first (`lockSchedules`),
 * then, after the moves, each receiver is checked (`checkWorkload`) on their
 * new schedule. A true overlap refuses the approval; short-turnaround and
 * overtime warnings refuse it only until the admin confirms exactly those
 * (`confirmedWarnings`, built with `personWarningKey`). Confirmed warnings go
 * into each shift's activity line.
 */
export async function approveShiftSwapRequest(
  requestId: string,
  confirmedWarnings: string[] = []
): Promise<SwapApprovalResult> {
  const actor = await requireActor(...SHIFT_MANAGER_ROLES);
  if (!Array.isArray(confirmedWarnings) || confirmedWarnings.length > 40 || confirmedWarnings.some((k) => typeof k !== "string")) {
    return { ok: false, error: "Something went wrong. Refresh the page and try again." };
  }
  const confirmed = new Set(confirmedWarnings);
  const { request, error } = await loadPendingApproval(actor, requestId);
  if (!request) return { ok: false, error: error! };

  const mismatch = disciplineMismatch(request.requester, request.targetUser);
  if (mismatch) return { ok: false, error: mismatch };

  if (request.giveShift.status !== "ASSIGNED" || request.giveShift.assignedWorkerId !== request.requesterId) {
    return { ok: false, error: SHIFT_GONE_MESSAGE.GIVE_SHIFT };
  }
  if (request.kind === "SWAP") {
    if (
      !request.receiveShift ||
      request.receiveShift.status !== "ASSIGNED" ||
      request.receiveShift.assignedWorkerId !== request.targetUserId
    ) {
      return { ok: false, error: SHIFT_GONE_MESSAGE.RECEIVE_SHIFT };
    }
  }

  const admin = await db.user.findUnique({ where: { id: actor.id }, select: { name: true } });
  const approverName = admin?.name ?? "Admin";
  const acceptedByName = firstName(request.targetUser.name);
  const action = SWAP_REASSIGNED_ACTION[request.kind];
  const now = new Date();

  // One entry per shift changing hands: the shift, who must still hold it,
  // who receives it, and the audit line.
  const moves = swapMoves(request)
    .map((move) => ({
      ...move,
      missing: move.shiftId === request.giveShiftId ? ("GIVE_SHIFT" as const) : ("RECEIVE_SHIFT" as const),
      details: buildSwapReassignmentDetails({
        fromName: move.from === request.requesterId ? request.requester.name : request.targetUser.name,
        toName: move.toName,
        acceptedByName,
        approvedByName: approverName,
        approvedByRole: actor.role === "MANAGER" ? "Manager" : "Admin",
      }),
    }))
    .sort((a, b) => (a.shiftId < b.shiftId ? -1 : 1));

  const outcome = await guardedTransaction<void, ApprovalRollback | "DEACTIVATED">(async (tx) => {
    await lockSchedules(tx, [request.requesterId, request.targetUserId]);
    // Both people must still be active, checked under a lock taken before any
    // shift row (see lockActiveAccount): a swap can't hand a shift to someone
    // being deactivated at this moment, and deactivating a giver can't race
    // this approval into a deadlock.
    for (const userId of [request.requesterId, request.targetUserId].sort()) {
      if (!(await lockActiveAccount(tx, userId))) throw new Rollback("DEACTIVATED");
    }

    const decided = await tx.shiftSwapRequest.updateMany({
      where: { id: requestId, status: "PENDING_APPROVAL" },
      data: { status: "APPROVED", approvedById: actor.id, approvedAt: now },
    });
    if (decided.count !== 1) throw new Rollback("DECIDED");

    for (const move of moves) {
      const moved = await tx.shift.updateMany({
        where: { id: move.shiftId, status: "ASSIGNED", assignedWorkerId: move.from },
        data: { assignedWorkerId: move.to, version: { increment: 1 } },
      });
      if (moved.count !== 1) throw new Rollback(move.missing);
    }

    // Judged on the schedules AFTER the exchange, read through this transaction.
    const receivers: (SwapReceiverWorkload & { shiftId: string })[] = [];
    for (const move of moves) {
      const shift = await tx.shift.findUniqueOrThrow({ where: { id: move.shiftId }, select: workloadShiftSelect });
      const check = await checkWorkload(tx, shift, { userId: move.to, position: move.toPosition }, "POST_PUBLISH_OVERRIDE", now);
      receivers.push({ userId: move.to, name: move.toName, check, shiftId: move.shiftId });
    }
    const blocked = receivers.flatMap((r) => r.check.blocks.map((b) => `${r.name}: ${b.message}`));
    if (blocked.length > 0) throw new Rollback<ApprovalRollback>({ blocked });
    const unconfirmed = receivers.some((r) => r.check.warnings.some((w) => !confirmed.has(personWarningKey(r.userId, w))));
    if (unconfirmed) {
      throw new Rollback<ApprovalRollback>({ warnings: receivers.map(({ userId, name, check }) => ({ userId, name, check })) });
    }

    for (const move of moves) {
      const receiver = receivers.find((r) => r.shiftId === move.shiftId)!;
      // The mockup's audit line has no closing period; add one only before a note.
      const note = confirmedWarningsNote(receiver.check.warnings);
      await tx.shiftActivity.create({
        data: {
          shiftId: move.shiftId,
          actorId: actor.id,
          action,
          details: note ? `${move.details}.${note}` : move.details,
        },
      });
    }
  });
  if (!outcome.ok) {
    if (outcome.result === "DEACTIVATED") {
      const gone = await db.user.findFirst({
        where: { id: { in: [request.requesterId, request.targetUserId] }, deactivatedAt: { not: null } },
        select: { name: true },
      });
      return { ok: false, error: `${gone?.name ?? "One of them"} was just deactivated, so this swap can't go ahead.` };
    }
    const failure = outcome.result;
    if (failure === "DECIDED") return { ok: false, error: await describeDecidedRequest(requestId) };
    if (failure === "GIVE_SHIFT" || failure === "RECEIVE_SHIFT") return { ok: false, error: SHIFT_GONE_MESSAGE[failure] };
    if ("blocked" in failure) return { ok: false, error: `Can't approve: ${failure.blocked.join("; ")}.` };
    return { ok: false, error: "Check these warnings before approving.", receivers: failure.warnings };
  }

  await notifyPartiesOfShiftSwapDecision({
    requesterId: request.requesterId,
    targetUserId: request.targetUserId,
    approved: true,
    approverName,
    kind: request.kind,
    shiftDateLabel: hospitalDateTime(request.giveShift.startsAt),
  });

  revalidatePath("/admin");
  revalidatePath("/admin/shift-swaps");
  revalidatePath(`/admin/shifts/${request.giveShiftId}`);
  if (request.receiveShift) revalidatePath(`/admin/shifts/${request.receiveShift.id}`);
  revalidatePath("/worker/schedule");

  return { ok: true };
}

/**
 * Terminal, no `Shift` row is touched. Conditional, so it can't overwrite an
 * approval. The reason is required and goes to both people in the notification.
 */
export async function denyShiftSwapRequest(requestId: string, rawReason: string): Promise<SwapApprovalResult> {
  const actor = await requireActor(...SHIFT_MANAGER_ROLES);
  const checked = checkDenialReason(rawReason);
  if (!checked.ok) return { ok: false, error: checked.error };
  const { request, error } = await loadPendingApproval(actor, requestId);
  if (!request) return { ok: false, error: error! };

  const admin = await db.user.findUnique({ where: { id: actor.id }, select: { name: true } });
  const approverName = admin?.name ?? "Admin";

  const decided = await db.shiftSwapRequest.updateMany({
    where: { id: requestId, status: "PENDING_APPROVAL" },
    data: { status: "DENIED", approvedById: actor.id, approvedAt: new Date(), denialReason: checked.reason },
  });
  if (decided.count !== 1) return { ok: false, error: await describeDecidedRequest(requestId) };

  await notifyPartiesOfShiftSwapDecision({
    requesterId: request.requesterId,
    targetUserId: request.targetUserId,
    approved: false,
    denialReason: checked.reason,
    approverName,
    kind: request.kind,
    shiftDateLabel: hospitalDateTime(request.giveShift.startsAt),
  });

  revalidatePath("/admin");
  revalidatePath("/admin/shift-swaps");

  return { ok: true };
}
