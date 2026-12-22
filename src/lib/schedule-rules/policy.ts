/**
 * The numbers the schedule rule checker enforces.
 *
 * PURE: no DB. Callers resolve a hospital's policy with
 * {@link schedulePolicyFor} (fed the `Hospital` row's settings) and pass it to
 * `evaluateAssignment`; tests pass their own.
 */

/**
 * Minimum rest between the end of one shift and the start of the next, in
 * hours, when the hospital has not set its own (`Hospital.minRestHours` is
 * null).
 *
 * PROVISIONAL: the real number comes from the union contract, which the
 * captain has not given yet (decision `double-booking-override`). 12 h is the
 * rest rule the captain set for the held per-person editor (C1) and the
 * planner plan's working default. When the contract number arrives, set it on
 * the hospital (`Hospital.minRestHours`) - or change this default if it holds
 * for every hospital.
 */
export const DEFAULT_MIN_REST_HOURS = 12;

/**
 * Paid hours in one 14-day pay period past which a worker is on overtime.
 * Landing exactly on the line is still straight time: "going over 75 hours in
 * a pay period" (Wei, 2026-12-22, replacing the earlier "75 and above"), so
 * ten 7.5 h shifts are a full straight-time period. Fixed for every hospital.
 */
export const PAY_PERIOD_OVERTIME_HOURS = 75;

/** Consecutive hospital-calendar days with a shift at which a reason is required. */
export const MAX_CONSECUTIVE_DAYS = 7;

/**
 * Two of a person's shifts at most this far apart (end to start) are a
 * back-to-back double - Days then Evenings the same day, a Night straight into
 * a Day, or the reverse. Any rest under `minRestHours` is overtime; a double is
 * the extreme case, named as such and overtime even with no minimum rest set.
 * An hour covers a short handover gap.
 */
export const DOUBLE_MAX_GAP_MINUTES = 60;

export interface SchedulePolicy {
  /** Under this many hours between two shifts is short rest: a warning, and overtime. */
  minRestHours: number;
  /** More than this many paid hours in a pay period is overtime. */
  payPeriodOvertimeHours: number;
  /** This many consecutive days with a shift needs a reason. */
  maxConsecutiveDays: number;
  /** Shifts at most this many minutes apart are a back-to-back double. */
  doubleMaxGapMinutes: number;
}

export const SCHEDULE_POLICY: SchedulePolicy = {
  minRestHours: DEFAULT_MIN_REST_HOURS,
  payPeriodOvertimeHours: PAY_PERIOD_OVERTIME_HOURS,
  maxConsecutiveDays: MAX_CONSECUTIVE_DAYS,
  doubleMaxGapMinutes: DOUBLE_MAX_GAP_MINUTES,
};

/**
 * The policy for a hospital: its `minRestHours` setting when set to a sane
 * value (0-24 h), otherwise {@link DEFAULT_MIN_REST_HOURS}. Everything else
 * is fixed by captain decision, so it is not per hospital.
 */
export function schedulePolicyFor(hospital: { minRestHours: number | null } | null | undefined): SchedulePolicy {
  const configured = hospital?.minRestHours;
  const valid = typeof configured === "number" && Number.isFinite(configured) && configured >= 0 && configured <= 24;
  return { ...SCHEDULE_POLICY, minRestHours: valid ? configured : DEFAULT_MIN_REST_HOURS };
}
