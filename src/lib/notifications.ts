import { db } from "./db";
import { sendEmail, newShiftEmailHtml, assignmentEmailHtml, shiftCancelledEmailHtml } from "./email";
import { hospitalDateTime } from "@/lib/timezone";
import type { Shift, User } from "@prisma/client";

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
}): Promise<void> {
  const { shift, selectedWorkerId, allBidderIds, selectedWarnings = [] } = opts;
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
            ? `You were selected for ${shift.title} on ${shiftDate}.${heads}`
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
 *   2. Request accepted -> the requester, AND every ADMIN (broadcast, reusing
 *      `notifyAdminsOfAvailabilityChange`'s pattern: a pending swap approval
 *      has no natural single owner the way a bid or cancellation does).
 *   3. Request approved/denied -> both the requester and the colleague.
 */
export async function notifyTargetOfShiftSwapRequest(opts: {
  targetUserId: string;
  requesterName: string;
  kind: "SWAP" | "GIVEAWAY";
  shiftDateLabel: string;
}): Promise<void> {
  const verb = opts.kind === "SWAP" ? "swap" : "give away";
  await db.notification.create({
    data: {
      userId: opts.targetUserId,
      type: "SWAP_REQUEST_RECEIVED",
      title: "Shift Swap Request",
      message: `${opts.requesterName} wants to ${verb} their shift on ${opts.shiftDateLabel} with you.`,
    },
  });
}

export async function notifyRequesterOfShiftSwapAccepted(opts: {
  requesterId: string;
  targetName: string;
  shiftDateLabel: string;
}): Promise<void> {
  await db.notification.create({
    data: {
      userId: opts.requesterId,
      type: "SWAP_REQUEST_ACCEPTED",
      title: "Shift Swap Accepted",
      message: `${opts.targetName} accepted your request for the shift on ${opts.shiftDateLabel}. Waiting on manager approval.`,
    },
  });
}

export async function notifyAdminsOfShiftSwapPendingApproval(opts: {
  requesterName: string;
  targetName: string;
  kind: "SWAP" | "GIVEAWAY";
  shiftDateLabel: string;
}): Promise<void> {
  const kindLabel = opts.kind === "SWAP" ? "Shift Swap" : "Shift Giveaway";
  const admins = await db.user.findMany({
    where: { role: "ADMIN" },
    select: { id: true },
  });

  await Promise.allSettled(
    admins.map((admin) =>
      db.notification.create({
        data: {
          userId: admin.id,
          type: "SWAP_APPROVAL_NEEDED",
          title: "Shift Swap Needs Approval",
          message: `${kindLabel} from ${opts.requesterName} to ${opts.targetName} (shift on ${opts.shiftDateLabel}) was accepted and needs your approval.`,
        },
      })
    )
  );
}

export async function notifyRequesterOfShiftSwapRejected(opts: {
  requesterId: string;
  targetName: string;
  shiftDateLabel: string;
}): Promise<void> {
  await db.notification.create({
    data: {
      userId: opts.requesterId,
      type: "SWAP_REQUEST_REJECTED",
      title: "Shift Swap Declined",
      message: `${opts.targetName} declined your request for the shift on ${opts.shiftDateLabel}.`,
    },
  });
}

/** Fires the same decision to both parties once a manager approves or denies a swap. */
export async function notifyPartiesOfShiftSwapDecision(opts: {
  requesterId: string;
  targetUserId: string;
  approved: boolean;
  approverName: string;
  kind: "SWAP" | "GIVEAWAY";
  shiftDateLabel: string;
}): Promise<void> {
  const kindLabel = opts.kind === "SWAP" ? "shift swap" : "shift giveaway";
  const type = opts.approved ? "SWAP_APPROVED" : "SWAP_DENIED";
  const title = opts.approved ? "Shift Swap Approved" : "Shift Swap Denied";
  const message = opts.approved
    ? `Your ${kindLabel} for the shift on ${opts.shiftDateLabel} was approved by ${opts.approverName}.`
    : `Your ${kindLabel} for the shift on ${opts.shiftDateLabel} was denied by ${opts.approverName}.`;

  await Promise.allSettled(
    [opts.requesterId, opts.targetUserId].map((userId) =>
      db.notification.create({ data: { userId, type, title, message } })
    )
  );
}
