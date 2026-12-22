/**
 * Built-in rotation templates: which shifts, how often they change, and which
 * days, turned into a full rotation pattern. PURE: no DB, no clock.
 */
import { MAX_ROTATION_WEEKS, type RotationDay } from "./rotation";

/** Weekdays worked (0 = Sunday) in odd weeks, then in even weeks. */
export type WorkingDays = readonly [readonly number[], readonly number[]];

export interface DaysPreset {
  key: string;
  label: string;
  days: WorkingDays;
}

const WEEKENDS: DaysPreset = { key: "WEEKENDS", label: "Weekends only", days: [[0, 6], [0, 6]] };

/** Ten 8 h shifts in two weeks, the most a pay period holds at straight time. */
const EIGHT_HOUR_DAYS: readonly DaysPreset[] = [
  { key: "WEEKDAYS", label: "Monday to Friday", days: [[1, 2, 3, 4, 5], [1, 2, 3, 4, 5]] },
  { key: "ALTERNATE", label: "5 a week, every other weekend", days: [[1, 2, 4, 5, 6], [0, 1, 3, 4, 5]] },
  WEEKENDS,
];

/** Six 12 h shifts in two weeks: a seventh would be overtime. */
const TWELVE_HOUR_DAYS: readonly DaysPreset[] = [
  { key: "ALTERNATE", label: "3 a week, every other weekend", days: [[1, 2, 6], [0, 3, 4]] },
  { key: "MIDWEEK", label: "Tuesday to Thursday", days: [[2, 3, 4], [2, 3, 4]] },
  WEEKENDS,
];

/**
 * The day patterns that suit a shift this long. "Weekends only" needs a single
 * shift: going from Saturday nights to Sunday days would be a double.
 */
export function daysPresets(shiftMinutes: number, shiftCount: number): readonly DaysPreset[] {
  const all = shiftMinutes > 10 * 60 ? TWELVE_HOUR_DAYS : EIGHT_HOUR_DAYS;
  return shiftCount > 1 ? all.filter((p) => p !== WEEKENDS) : all;
}

/** The weekdays worked in weeks 1 and 2 of an existing pattern. A one-week pattern repeats. */
export function workingDaysOf(days: Iterable<number>, weeks: number): WorkingDays {
  const all = Array.from(days);
  const inWeek = (w: number) => all.filter((i) => Math.floor(i / 7) === w).map((i) => i % 7).sort((a, b) => a - b);
  return [inWeek(0), inWeek(weeks > 1 ? 1 : 0)];
}

/**
 * The rotation that works `days`, `weeksEach` weeks on each shift in turn. It
 * is as short as it can be and still repeat cleanly; null when that is longer
 * than a rotation may be.
 */
export function buildPattern(input: {
  /** The shifts taken in turn. */
  templateIds: readonly string[];
  weeksEach: number;
  days: WorkingDays;
}): { weeks: number; days: RotationDay[] } | null {
  const { templateIds, days } = input;
  if (templateIds.length === 0) return null;
  const weeksEach = templateIds.length === 1 ? 1 : input.weeksEach;
  const alternates = days[0].join() !== days[1].join();
  const cycle = templateIds.length * weeksEach;
  const weeks = alternates && cycle % 2 === 1 ? cycle * 2 : cycle;
  if (weeks > MAX_ROTATION_WEEKS) return null;
  const out: RotationDay[] = [];
  for (let w = 0; w < weeks; w++) {
    const templateId = templateIds[Math.floor(w / weeksEach) % templateIds.length];
    for (const d of days[w % 2]) out.push({ dayIndex: w * 7 + d, templateId });
  }
  return { weeks, days: out };
}
