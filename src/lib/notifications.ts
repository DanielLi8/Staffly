import { db } from "./db";
import { sendEmail, newShiftEmailHtml, assignmentEmailHtml, shiftCancelledEmailHtml } from "./email";
import { hospitalDateTime, hospitalTime } from "@/lib/timezone";
import type { Shift, ShiftSwapKind, User } from "@prisma/client";
import {
  swapApprovalNeededCopy,
  swapDecisionCopy,
  swapRequestAcceptedCopy,
  swapRequestReceivedCopy,
  swapRequestRejectedCopy,
} from "@/lib/shift-swap/notification-copy";

const APP_URL = process.env.NEXTAUTH_URL ?? "http://localhost:3000";

export async function notifyWorkersOfNewShift(
  shift: Shift,
  workers: Pick<User, "id" | "name" | "email">[]
): Promise<void> {
  const shiftDate = hospitalDateTime(shift.startsAt);

  await Promise.allSettled(
    workers.map(async (worker) => {
      await db.notification.create({
        data: {
          userId: worker.id,
          type: "NEW_SHIFT",
          title: "New Shift Available",
          message: `A new callout shift (${shift.title}) is available on ${shiftDate}.`,
          shiftId: shift.id,
        },
      });

      await sendEmail({
        to: worker.email,
        subject: `New Shift Available – ${shift.title}`,
        html: newShiftEmailHtml({
          workerName: worker.name,
          shiftTitle: shift.title,
          unit: shift.unit,
          date: shiftDate,
          appUrl: APP_URL,
        }),
      });
    })
  );
}

/**
 * A new or updated bid, sent in-app to EVERY admin rather than only the one who
 * posted the shift: any admin may be the one covering the callout, and once
 * outreach has ended (stopped, or every tier contacted) a late bid is the only
 * signal anyone gets that the shift can now be filled.
 */
export async function notifyAdminsOfNewBid(opts: {
  workerName: string;
  shift: Pick<Shift, "id" | "title">;
  /** Optional channel hint, e.g. "by text" / "by phone", for outreach replies. */
  via?: string | null;
  /** The callout had stopped or run out of tiers when this bid arrived. */
  outreachEnded?: boolean;
}): Promise<void> {
  const admins = await db.user.findMany({
    where: { role: "ADMIN" },
    select: { id: true },
  });
  if (admins.length === 0) return;

  const via = opts.via ? ` ${opts.via}` : "";
  const late = opts.outreachEnded ? " (outreach had ended)" : "";
  await db.notification.createMany({
    data: admins.map((admin) => ({
      userId: admin.id,
      type: "BID_SUBMITTED" as const,
      title: "New Bid Received",
      message: `${opts.workerName} bid on ${opts.shift.title}${via}${late}.`,
      shiftId: opts.shift.id,
    })),
  });
}

/**
 * In-app nudge to the scheduler who owns a callout: the cascade widened, ran out
 * of tiers, or the shift start passed unfilled. Reminders, never auto-actions -
 * the scheduler stays in control of the callout.
 */
export async function notifySchedulerOfCallout(opts: {
  schedulerId: string;
  type: "CALLOUT_ESCALATED" | "CALLOUT_REMINDER";
  title: string;
  message: string;
  shiftId: string;
}): Promise<void> {
  await db.notification.create({
    data: {
      userId: opts.schedulerId,
      type: opts.type,
      title: opts.title,
      message: opts.message,
      shiftId: opts.shiftId,
    },
  });
}

export async function notifyWorkerOfCancellation(opts: {
  shift: Shift;
  workerId: string;
}): Promise<void> {
  const { shift, workerId } = opts;
  const shiftDate = hospitalDateTime(shift.startsAt);

  const worker = await db.user.findUnique({
    where: { id: workerId },
    select: { id: true, name: true, email: true },
  });
  if (!worker) return;

  await db.notification.create({
    data: {
      userId: worker.id,
      type: "SHIFT_CANCELLED",
      title: "Shift Cancelled",
      message: `Your shift (${shift.title}) on ${shiftDate} was cancelled.`,
      shiftId: shift.id,
    },
  });

  await sendEmail({
    to: worker.email,
    subject: `Shift Cancelled – ${shift.title}`,
    html: shiftCancelledEmailHtml({
      workerName: worker.name,
      shiftTitle: shift.title,
      date: shiftDate,
      appUrl: APP_URL,
    }),
  });
}

/**
 * A confirmation receipt to the worker themselves after they save an
 * availability change (see `saveAvailability` in `src/app/actions/availability.ts`).
 */
/**
 * Tell a worker their shift was recorded as a sick call, so it has left their
 * schedule. In-app only, like the other schedule-change notices.
 */
export async function notifyWorkerOfSickCall(opts: { shift: Shift; workerId: string }): Promise<void> {
  const { shift, workerId } = opts;
  await db.notification.create({
    data: {
      userId: workerId,
      type: "SHIFT_SICK_CALL",
      title: "Sick Call Recorded",
      message: `Your shift (${shift.title}) on ${hospitalDateTime(shift.startsAt)} was recorded as a sick call and taken off your schedule.`,
      shiftId: shift.id,
    },
  });
}

/** Tell a worker the hours of a shift they are on were changed. In-app only. */
export async function notifyWorkerOfTimeChange(opts: {
  workerId: string;
  shift: Pick<Shift, "id" | "title">;
  before: { startsAt: Date; endsAt: Date };
  after: { startsAt: Date; endsAt: Date };
}): Promise<void> {
  const { before, after } = opts;
  await db.notification.create({
    data: {
      userId: opts.workerId,
      type: "SHIFT_TIME_CHANGED",
      title: "Shift Hours Changed",
      message: `Now ${hospitalDateTime(after.startsAt)} to ${hospitalTime(after.endsAt)}, was ${hospitalDateTime(before.startsAt)} to ${hospitalTime(before.endsAt)} (${opts.shift.title}).`,
      shiftId: opts.shift.id,
    },
  });
}

export async function notifyWorkerOfAvailabilityUpdate(opts: {
  workerId: string;
  dateLabel: string;
}): Promise<void> {
  await db.notification.create({
    data: {
      userId: opts.workerId,
      type: "AVAILABILITY_UPDATED",
      title: "Availability Updated",
      message: `Your availability for ${opts.dateLabel} was updated.`,
    },
  });
}

/**
 * Broadcasts to every ADMIN, not a single owner: unlike a bid or a
 * cancellation, an availability change has no shift/campaign it belongs to,
 * yet it can affect any admin's already-running callout or future staffing.
 * There is no existing "notify every admin" helper elsewhere in this file to
 * reuse - this is the first one.
 */
export async function notifyAdminsOfAvailabilityChange(opts: {
  workerName: string;
  dateLabel: string;
}): Promise<void> {
  const admins = await db.user.findMany({
    where: { role: "ADMIN" },
    select: { id: true },
  });

  await Promise.allSettled(
    admins.map((admin) =>
      db.notification.create({
        data: {
          userId: admin.id,
          type: "AVAILABILITY_UPDATED",
          title: "Worker Availability Changed",
          message: `${opts.workerName}'s availability for ${opts.dateLabel} changed.`,
        },
      })
    )
  );
}

export async function notifyWorkersOfAssignment(opts: {
  shift: Shift;
  selectedWorkerId: string;
  allBidderIds: string[];
  /** Rest/hours warnings the admin confirmed for the selected worker (`assignWorker`). */
  selectedWarnings?: string[];
  /** How the shift is paid, e.g. "This shift is overtime." (`awardPayNote`). */
  selectedPayNotice?: string;
}): Promise<void> {
  const { shift, selectedWorkerId, allBidderIds, selectedWarnings = [], selectedPayNotice } = opts;
  const heads = selectedWarnings.length > 0 ? ` Heads up: ${selectedWarnings.join("; ")}.` : "";
  const shiftDate = hospitalDateTime(shift.startsAt);

  const workers = await db.user.findMany({
    where: { id: { in: allBidderIds } },
    select: { id: true, name: true, email: true },
  });

  await Promise.allSettled(
    workers.map(async (worker) => {
      const selected = worker.id === selectedWorkerId;

      await db.notification.create({
        data: {
          userId: worker.id,
          type: selected ? "BID_SELECTED" : "BID_NOT_SELECTED",
          title: selected ? "You've Been Assigned!" : "Shift Filled",
          message: selected
            ? `You were selected for ${shift.title} on ${shiftDate}.${selectedPayNotice ? ` ${selectedPayNotice}` : ""}${heads}`
            : `Another worker was selected for ${shift.title}.`,
          shiftId: shift.id,
        },
      });

      await sendEmail({
        to: worker.email,
        subject: selected
          ? `You've Been Assigned – ${shift.title}`
          : `Shift Filled – ${shift.title}`,
        html: assignmentEmailHtml({
          workerName: worker.name,
          shiftTitle: shift.title,
          date: shiftDate,
          selected,
          appUrl: APP_URL,
        }),
      });
    })
  );
}

/**
 * Shift Swap / Giveaway pipeline notifications (in-app only, per the brief -
 * email is explicitly out of scope here, same as `notifyWorkerOfAvailabilityUpdate`).
 * Three distinct moments, each firing its own notification(s):
 *   1. Request sent -> the target colleague.
 *   2. Request accepted -> the requester, AND every ADMIN plus the unit's managers (broadcast, reusing
 *      `notifyAdminsOfAvailabilityChange`'s pattern: a pending swap approval
 *      has no natural single owner the way a bid or cancellation does).
 *   3. Request approved/denied -> both the requester and the colleague.
 */
export async function notifyTargetOfShiftSwapRequest(opts: {
  targetUserId: string;
  requesterName: string;
  kind: ShiftSwapKind;
  shiftDateLabel: string;
  receiveShiftDateLabel?: string | null;
}): Promise<void> {
  await db.notification.create({
    data: { userId: opts.targetUserId, type: "SWAP_REQUEST_RECEIVED", ...swapRequestReceivedCopy(opts) },
  });
}

export async function notifyRequesterOfShiftSwapAccepted(opts: {
  requesterId: string;
  targetName: string;
  kind: ShiftSwapKind;
  shiftDateLabel: string;
}): Promise<void> {
  await db.notification.create({
    data: { userId: opts.requesterId, type: "SWAP_REQUEST_ACCEPTED", ...swapRequestAcceptedCopy(opts) },
  });
}

export async function notifyApproversOfShiftSwap(opts: {
  /** The unit whose shift is being given up: its managers can approve too. */
  departmentId: string;
  requesterName: string;
  targetName: string;
  kind: ShiftSwapKind;
  shiftDateLabel: string;
}): Promise<void> {
  const copy = swapApprovalNeededCopy(opts);
  const approvers = await db.user.findMany({
    where: {
      OR: [
        { role: "ADMIN" },
        {
          role: "MANAGER",
          deactivatedAt: null,
          departmentMemberships: { some: { departmentId: opts.departmentId } },
        },
      ],
    },
    select: { id: true },
  });

  await Promise.allSettled(
    approvers.map((approver) =>
      db.notification.create({ data: { userId: approver.id, type: "SWAP_APPROVAL_NEEDED", ...copy } })
    )
  );
}

export async function notifyRequesterOfShiftSwapRejected(opts: {
  requesterId: string;
  targetName: string;
  kind: ShiftSwapKind;
  shiftDateLabel: string;
}): Promise<void> {
  await db.notification.create({
    data: { userId: opts.requesterId, type: "SWAP_REQUEST_REJECTED", ...swapRequestRejectedCopy(opts) },
  });
}

/** Fires the same decision to both parties once a manager approves or denies a swap. */
export async function notifyPartiesOfShiftSwapDecision(opts: {
  requesterId: string;
  targetUserId: string;
  approved: boolean;
  approverName: string;
  kind: ShiftSwapKind;
  shiftDateLabel: string;
  denialReason?: string | null;
}): Promise<void> {
  const type = opts.approved ? "SWAP_APPROVED" : "SWAP_DENIED";
  const copy = swapDecisionCopy(opts);

  await Promise.allSettled(
    [opts.requesterId, opts.targetUserId].map((userId) =>
      db.notification.create({ data: { userId, type, ...copy } })
    )
  );
}

/** One in-app note per person when a unit's upcoming schedule is published. */
export async function notifyStaffOfPostedSchedule(opts: {
  /** "Medical/Surgical schedule for January to February 2027". */
  schedule: string;
  people: { userId: string; count: number }[];
}): Promise<void> {
  await db.notification.createMany({
    data: opts.people.map((p) => ({
      userId: p.userId,
      type: "SCHEDULE_POSTED" as const,
      title: "New Schedule Posted",
      message: `The ${opts.schedule} is posted. You have ${p.count} ${p.count === 1 ? "shift" : "shifts"}.`,
    })),
  });
}
