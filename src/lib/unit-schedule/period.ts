/**
 * The pay period a unit schedule grid shows. PURE: no DB, no clock (the caller
 * passes today's hospital day key).
 *
 * A period is named by its first hospital day key (`yyyy-MM-dd`, always a
 * Sunday), so `?period=` links stay readable and page by 14 days.
 */
import { calendarDateKey, PAY_PERIOD_LENGTH_DAYS, payPeriodFor, payPeriodLabel } from "@/lib/schedule-rules/pay-period";
import { isDayKey } from "@/lib/staffing/targets";
import { addDaysToKey, dayKeysBetween, hospitalInstant } from "@/lib/timezone";
import { isMonthKey } from "./month";

const NOON = 12 * 60;

const periodOf = (dayKey: string) => payPeriodFor(hospitalInstant(dayKey, NOON));

/** First day of the pay period `dayKey` falls in. */
export function periodStartFor(dayKey: string): string {
  return calendarDateKey(periodOf(dayKey).start);
}

/** The start shifted by whole pay periods (negative goes back). */
export function addPeriods(start: string, periods: number): string {
  return addDaysToKey(start, periods * PAY_PERIOD_LENGTH_DAYS);
}

/** The 14 hospital day keys of the period starting on `start`. */
export function periodDayKeys(start: string): string[] {
  return dayKeysBetween(start, addDaysToKey(start, PAY_PERIOD_LENGTH_DAYS - 1));
}

/** `"Jan 10-23, 2027"`, `"Dec 27 - Jan 9, 2027"` (the year it ends in). */
export function periodLabel(start: string): string {
  const period = periodOf(start);
  return `${payPeriodLabel(period)}, ${period.end.getFullYear()}`;
}

/**
 * The period to open: any day in `?period=` picks the period it is in; an
 * older `?month=` link opens the period with that month's 1st (today's period
 * for the current month); otherwise today's.
 */
export function parsePeriodStart(raw: { period?: string; month?: string }, todayKey: string): string {
  if (raw.period && isDayKey(raw.period)) return periodStartFor(raw.period);
  if (isMonthKey(raw.month) && raw.month !== todayKey.slice(0, 7)) return periodStartFor(`${raw.month}-01`);
  return periodStartFor(todayKey);
}

/** True for a Sunday that isn't the first column: where a grid draws the line between weeks. */
export function startsNewWeek(dayKeys: readonly string[], dayKey: string): boolean {
  return dayKey !== dayKeys[0] && new Date(`${dayKey}T12:00:00Z`).getUTCDay() === 0;
}
