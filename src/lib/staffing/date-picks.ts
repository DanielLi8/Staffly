/**
 * Picking the dates a staffing change applies to. PURE: no DB, no clock.
 * Dates are hospital day keys (`yyyy-MM-dd`); a pick is any set of them, so
 * "every weekend this month" and "Christmas Day" are the same kind of thing.
 */
import { monthDayKeys } from "@/lib/unit-schedule/month";
import type { DayOfWeek, StaffingRole } from "@prisma/client";
import { DISPLAY_DAYS, dayOfWeekOfKey, isWeekend } from "./targets";

export type MonthPick = "weekdays" | "weekends" | "month" | DayOfWeek;

/** The month's days from today on: the past can't be changed. */
export function openDays(month: string, today: string): string[] {
  return monthDayKeys(month).filter((k) => k >= today);
}

/** The open days a quick pick or a weekday heading stands for. */
export function daysForPick(month: string, today: string, pick: MonthPick): string[] {
  return openDays(month, today).filter((key) => {
    const day = dayOfWeekOfKey(key);
    if (pick === "month") return true;
    if (pick === "weekdays") return !isWeekend(day);
    if (pick === "weekends") return isWeekend(day);
    return day === pick;
  });
}

/** Blank cells before the 1st, in a Monday-first calendar. */
export function leadingBlanks(month: string): number {
  return DISPLAY_DAYS.indexOf(dayOfWeekOfKey(`${month}-01`));
}

export function withDays(selected: ReadonlySet<string>, days: readonly string[], on: boolean): Set<string> {
  const next = new Set(selected);
  for (const day of days) {
    if (on) next.add(day);
    else next.delete(day);
  }
  return next;
}

export function allPicked(selected: ReadonlySet<string>, days: readonly string[]): boolean {
  return days.length > 0 && days.every((d) => selected.has(d));
}

export interface DateChange {
  templateId: string;
  date: string;
  role: StaffingRole;
  count: number;
  reason: string | null;
  setByName: string | null;
}

export interface DateChangeGroup<T extends DateChange> {
  dates: string[];
  /** One entry per shift x role, each the same on every date. */
  changes: T[];
}

/**
 * The changed dates, with dates that carry exactly the same changes (number,
 * reason and author) folded into one entry, soonest first. `overrides` must be
 * sorted by date.
 */
export function groupDateChanges<T extends DateChange>(overrides: readonly T[]): DateChangeGroup<T>[] {
  const byDate = new Map<string, T[]>();
  for (const o of overrides) byDate.set(o.date, [...(byDate.get(o.date) ?? []), o]);

  const groups = new Map<string, DateChangeGroup<T>>();
  byDate.forEach((changes, date) => {
    const signature = JSON.stringify(
      changes.map((c) => [c.templateId, c.role, c.count, c.reason, c.setByName].map(String)).sort()
    );
    const group = groups.get(signature);
    if (group) group.dates.push(date);
    else groups.set(signature, { dates: [date], changes });
  });
  return Array.from(groups.values());
}
