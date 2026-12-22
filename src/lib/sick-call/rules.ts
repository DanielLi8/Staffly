/**
 * Sick-call rules, kept pure (no DB, no clock - `now` is an input) so the admin
 * page can hide an action the server would refuse, with the same reason.
 *
 * A sick call takes the assigned worker off a shift that has not ended yet. The
 * admin then decides separately whether to post a cover callout: the cover is
 * a NEW shift with the same department, role and location, so the original
 * shift's callout history (campaign, outreach, bids, declines) stays intact and
 * the cascade runs on a clean slate.
 */
import type { ShiftStatus } from "@prisma/client";

export const SICK_CALL_MESSAGES = {
  notAssigned: "Only an assigned shift can be marked as a sick call.",
  ended: "This shift has already ended.",
  tooLateToCover: "This shift ends too soon to post a cover callout.",
} as const;

/** Longest note an admin can attach to a sick call. */
export const SICK_CALL_NOTE_MAX = 500;

/** Cover callouts start on a quarter hour, so a mid-shift cover reads cleanly. */
export const COVER_START_STEP_MINUTES = 15;

const MINUTE_MS = 60_000;

interface ShiftWindow {
  startsAt: Date;
  endsAt: Date;
}

/** Why a sick call can't be recorded on this shift, or null if it can. */
export function sickCallBlockReason(
  shift: ShiftWindow & { status: ShiftStatus; assignedWorkerId: string | null },
  now: Date
): string | null {
  if (shift.status !== "ASSIGNED" || !shift.assignedWorkerId) return SICK_CALL_MESSAGES.notAssigned;
  if (shift.endsAt <= now) return SICK_CALL_MESSAGES.ended;
  return null;
}

/**
 * The hours a cover callout is posted for. Before the shift starts that is the
 * whole shift; once it is under way (the worker went home sick) the cover
 * starts at the next quarter hour, because a callout can only be posted for a
 * start in the future. Null when no useful window is left.
 */
export function coverShiftWindow(shift: ShiftWindow, now: Date): ShiftWindow | null {
  if (shift.startsAt > now) return { startsAt: shift.startsAt, endsAt: shift.endsAt };
  const step = COVER_START_STEP_MINUTES * MINUTE_MS;
  const startsAt = new Date(Math.floor(now.getTime() / step) * step + step);
  if (startsAt >= shift.endsAt) return null;
  return { startsAt, endsAt: shift.endsAt };
}
