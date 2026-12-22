/**
 * The months an upcoming schedule covers. PURE: no DB, no clock.
 */
import { addMonths, monthDayKeys, monthLabel } from "@/lib/unit-schedule/month";

export const DEFAULT_PLAN_MONTHS = 2;
export const MAX_PLAN_MONTHS = 3;
/** How far ahead of this month a new schedule can start. */
export const MAX_MONTHS_AHEAD = 12;

export interface PlanPeriod {
  /** `yyyy-MM`, inclusive. */
  firstMonth: string;
  lastMonth: string;
}

export function planPeriod(firstMonth: string, months: number): PlanPeriod {
  return { firstMonth, lastMonth: addMonths(firstMonth, months - 1) };
}

export function planMonths(period: PlanPeriod): string[] {
  const out: string[] = [];
  for (let m = period.firstMonth; m <= period.lastMonth; m = addMonths(m, 1)) out.push(m);
  return out;
}

export function planDayKeys(period: PlanPeriod): string[] {
  return planMonths(period).flatMap(monthDayKeys);
}

/** "January 2027", "January to February 2027", "December 2026 to January 2027". */
export function planPeriodLabel(period: PlanPeriod): string {
  const { firstMonth, lastMonth } = period;
  if (firstMonth === lastMonth) return monthLabel(firstMonth);
  const first = monthLabel(firstMonth);
  return `${firstMonth.slice(0, 4) === lastMonth.slice(0, 4) ? first.split(" ")[0] : first} to ${monthLabel(lastMonth)}`;
}

/** Where the next schedule starts: after the last one published, and never before next month. */
export function suggestedFirstMonth(today: string, lastPublishedMonth: string | null): string {
  const next = addMonths(today.slice(0, 7), 1);
  if (!lastPublishedMonth) return next;
  const after = addMonths(lastPublishedMonth, 1);
  return after > next ? after : next;
}

/** Null when a schedule can start there, otherwise what is wrong. */
export function validatePlanPeriod(firstMonth: string, months: number, today: string): string | null {
  const thisMonth = today.slice(0, 7);
  if (!Number.isInteger(months) || months < 1 || months > MAX_PLAN_MONTHS) {
    return `A schedule covers 1 to ${MAX_PLAN_MONTHS} months.`;
  }
  if (firstMonth < thisMonth) return "Pick this month or a later one.";
  if (firstMonth > addMonths(thisMonth, MAX_MONTHS_AHEAD)) return "Pick a month within the next year.";
  return null;
}
