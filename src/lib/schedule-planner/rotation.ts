/**
 * A person's normal rotation: a pattern of shifts that repeats every `weeks`
 * weeks. PURE: no DB, no clock.
 *
 * Day 0 is `startsOn`, always a Sunday so rotation weeks line up with pay
 * periods, and day `n` repeats at `n + weeks * 7` in both directions. A day
 * with no entry is off. Everything is hospital day keys, so DST never moves a
 * rotation day.
 */
import { addDaysToKey } from "@/lib/timezone";
import { isDayKey } from "@/lib/staffing/targets";

export const MIN_ROTATION_WEEKS = 1;
export const MAX_ROTATION_WEEKS = 12;
/** Wei, 2026-12-22: a full-time rotation usually runs about a month and a half. */
export const DEFAULT_ROTATION_WEEKS = 6;

/** The longest stretch filled into the live schedule in one go: the longest rotation, once through. */
export const MAX_FILL_DAYS = MAX_ROTATION_WEEKS * 7;

export interface RotationDay {
  dayIndex: number;
  templateId: string;
}

export interface RotationPattern {
  weeks: number;
  /** Day key of day 0 (a Sunday). */
  startsOn: string;
  days: readonly RotationDay[];
}

const utcDay = (key: string) => {
  const [y, m, d] = key.split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
};

const mod = (n: number, by: number) => ((n % by) + by) % by;

/** The Sunday on or before a day. */
export function sundayOf(dayKey: string): string {
  const weekday = new Date(utcDay(dayKey) * 86_400_000).getUTCDay();
  return addDaysToKey(dayKey, -weekday);
}

/** Which day of the pattern (0 .. weeks * 7 - 1) a date is. */
export function rotationDayIndex(rotation: Pick<RotationPattern, "weeks" | "startsOn">, dayKey: string): number {
  return mod(utcDay(dayKey) - utcDay(rotation.startsOn), rotation.weeks * 7);
}

/** The template the rotation puts on each date it works; days off are left out. */
export function rotationShifts(rotation: RotationPattern, dayKeys: readonly string[]): Map<string, string> {
  const byIndex = new Map(rotation.days.map((d) => [d.dayIndex, d.templateId]));
  const out = new Map<string, string>();
  for (const key of dayKeys) {
    const templateId = byIndex.get(rotationDayIndex(rotation, key));
    if (templateId) out.set(key, templateId);
  }
  return out;
}

/** The rotation week (1-based) the week of `sunday` is. */
export function rotationWeekOn(rotation: Pick<RotationPattern, "weeks" | "startsOn">, sunday: string): number {
  return Math.floor(rotationDayIndex(rotation, sunday) / 7) + 1;
}

/** The `startsOn` that makes the week of `sunday` rotation week `week` (1-based). */
export function startsOnForWeek(sunday: string, week: number): string {
  return addDaysToKey(sunday, -(week - 1) * 7);
}

/** Null when the pattern can be saved, otherwise what is wrong with it. */
export function validateRotation(rotation: RotationPattern): string | null {
  const { weeks, startsOn, days } = rotation;
  if (!Number.isInteger(weeks) || weeks < MIN_ROTATION_WEEKS || weeks > MAX_ROTATION_WEEKS) {
    return `A rotation runs ${MIN_ROTATION_WEEKS} to ${MAX_ROTATION_WEEKS} weeks.`;
  }
  if (!isDayKey(startsOn) || sundayOf(startsOn) !== startsOn) return "A rotation starts on a Sunday.";
  const seen = new Set<number>();
  for (const d of days) {
    if (!Number.isInteger(d.dayIndex) || d.dayIndex < 0 || d.dayIndex >= weeks * 7 || seen.has(d.dayIndex)) {
      return "The rotation has a day outside its weeks. Reload the page and try again.";
    }
    seen.add(d.dayIndex);
  }
  return null;
}

/** Null when these days can be filled from a rotation, otherwise what is wrong with them. */
export function validateFillRange(from: string, to: string, today: string): string | null {
  if (!isDayKey(from) || !isDayKey(to)) return "Pick a first and a last day.";
  if (to < from) return "The last day is before the first day.";
  if (from < today) return "Pick a first day that isn't in the past.";
  if (utcDay(to) - utcDay(from) >= MAX_FILL_DAYS) return `Fill at most ${MAX_ROTATION_WEEKS} weeks at a time.`;
  return null;
}
