/**
 * The stretch of a draft on screen: one pay period (the default, wide enough
 * to read) or a whole month (the overview). PURE: no DB, no clock.
 *
 * A pay period at either end of a draft reaches past it. Its 14 days are all
 * shown, so the neighbouring schedule can be seen, but only the draft's own
 * days can be changed (`inPlan`).
 */
import { isDayKey } from "@/lib/staffing/targets";
import { addDaysToKey } from "@/lib/timezone";
import { monthDayKeys, monthLabel } from "@/lib/unit-schedule/month";
import { addPeriods, periodDayKeys, periodLabel, periodStartFor } from "@/lib/unit-schedule/period";
import { planDayKeys, planMonths, type PlanPeriod } from "./period";

export interface PlanSpan {
  label: string;
  dayKeys: string[];
  /** Set in the month overview; null when a pay period is on screen. */
  month: string | null;
  /** The `?month=` / `?period=` that shows the same days the other way. */
  monthLink: string;
  periodLink: string;
  /** First days of the neighbouring pay periods, null at the draft's ends. */
  prev: string | null;
  next: string | null;
}

export const inPlan = (plan: PlanPeriod, dayKey: string) =>
  dayKey.slice(0, 7) >= plan.firstMonth && dayKey.slice(0, 7) <= plan.lastMonth;

/**
 * The period to open for a month: the one its 7th is in, so at least a week of
 * it shows, or today's when the month is under way.
 */
function openingPeriod(month: string, today: string): string {
  return periodStartFor(today.startsWith(month) ? today : `${month}-07`);
}

/** The days `?period=` or `?month=` ask for; anything outside the draft opens its start. */
export function planSpan(plan: PlanPeriod, raw: { period?: string; month?: string }, today: string): PlanSpan {
  const months = planMonths(plan);
  if (raw.month && months.includes(raw.month)) {
    return {
      label: monthLabel(raw.month),
      dayKeys: monthDayKeys(raw.month),
      month: raw.month,
      monthLink: raw.month,
      periodLink: openingPeriod(raw.month, today),
      prev: null,
      next: null,
    };
  }
  const days = planDayKeys(plan);
  const lastDay = days[days.length - 1];
  const touches = (start: string) => start <= lastDay && addDaysToKey(start, 13) >= days[0];

  const asked = raw.period && isDayKey(raw.period) ? periodStartFor(raw.period) : null;
  const start = asked && touches(asked) ? asked : openingPeriod(inPlan(plan, today) ? today.slice(0, 7) : months[0], today);
  const [prev, next] = [addPeriods(start, -1), addPeriods(start, 1)];
  const dayKeys = periodDayKeys(start);
  return {
    label: periodLabel(start),
    dayKeys,
    month: null,
    monthLink: dayKeys.find((d) => inPlan(plan, d))!.slice(0, 7),
    periodLink: start,
    prev: touches(prev) ? prev : null,
    next: touches(next) ? next : null,
  };
}
