/** Account-state vocabulary shared by the Staff page and its actions. Pure. */

export const DEACTIVATION_REASONS = ["Resigned", "Retired", "End of contract", "Terminated", "Other"] as const;
export type DeactivationReason = (typeof DEACTIVATION_REASONS)[number];

/**
 * - ACTIVE: can sign in.
 * - PENDING: added by an admin and has no password yet, so they can't sign in
 *   until they use their set-password link (`src/lib/staff/invite.ts`).
 * - DEACTIVATED: access removed; history kept.
 */
export type StaffStatus = "ACTIVE" | "PENDING" | "DEACTIVATED";

export const STAFF_STATUS_LABEL: Record<StaffStatus, string> = {
  ACTIVE: "Active",
  PENDING: "Pending",
  DEACTIVATED: "Deactivated",
};

export function staffStatus(user: { deactivatedAt: Date | null; hasPassword: boolean }): StaffStatus {
  if (user.deactivatedAt) return "DEACTIVATED";
  return user.hasPassword ? "ACTIVE" : "PENDING";
}

/**
 * One of the person's assigned shifts that hasn't ended. Deactivating them
 * reopens the ones that haven't started yet (see `deactivateStaffMember`) and
 * leaves one already under way assigned.
 */
export interface UpcomingShift {
  id: string;
  startsAt: Date;
  endsAt: Date;
  departmentName: string;
}

/** Which of the person's upcoming assigned shifts deactivation reopens: those not yet started. */
export function splitUpcomingShifts<T extends { startsAt: Date }>(
  shifts: T[],
  now: Date
): { toReopen: T[]; underWay: T[] } {
  return {
    toReopen: shifts.filter((s) => s.startsAt > now),
    underWay: shifts.filter((s) => s.startsAt <= now),
  };
}
