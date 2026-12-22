/**
 * What each person declared, as the unit schedule grid draws it: one mark per
 * shift of the unit's pattern (Day | Evening | Night), per hospital day.
 * PURE: no DB, no clock.
 *
 * It answers the question the rule checker asks when a shift is placed
 * (`shiftAvailabilityConflict`), so the grid never promises a placement the
 * server would then refuse:
 *
 * - `UNAVAILABLE`: a Not available block overlaps the shift (placing is blocked).
 * - `AVAILABLE`: declared Available time covers the whole shift.
 * - `NONE`: nothing declared, or it covers only part of the shift. The hours
 *   themselves are in `label`.
 */
import { availabilityCovers } from "@/lib/availability/conflicts";
import type { AvailabilityRowLike } from "@/lib/availability/blocks";
import { addDaysToKey, dayKeysBetween, hospitalDate, hospitalInstant, hospitalTime } from "@/lib/timezone";
import { endsNextDay, MINUTES_PER_DAY } from "@/lib/staffing/templates";

export type AvailabilityMark = "AVAILABLE" | "UNAVAILABLE" | "NONE";

export interface AvailabilityTemplate {
  startMinute: number;
  endMinute: number;
}

export interface UnitAvailabilityRow extends AvailabilityRowLike {
  userId: string;
}

export interface DayAvailability {
  /** One mark per template, in the order given. */
  marks: AvailabilityMark[];
  /** The declared hours in words: "available 07:00-19:00", "not available all day". */
  label: string;
}

function rowLabel(row: AvailabilityRowLike, day: string, dayStart: Date, dayEnd: Date): string {
  const what = row.status === "AVAILABLE" ? "available" : "not available";
  if (row.startsAt <= dayStart && row.endsAt >= dayEnd) return `${what} all day`;
  const from = row.startsAt < dayStart ? "00:00" : hospitalTime(row.startsAt, false);
  const until = hospitalTime(row.endsAt, false);
  const nextDay = row.endsAt > dayEnd && hospitalDate(row.endsAt) !== day;
  return `${what} ${from}-${until}${nextDay ? " (next day)" : ""}`;
}

/** `userId -> dayKey -> what they declared`; days with nothing to show are left out. */
export function availabilityByMemberDay(
  rows: readonly UnitAvailabilityRow[],
  dayKeys: readonly string[],
  templates: readonly AvailabilityTemplate[]
): Map<string, Map<string, DayAvailability>> {
  const inRange = new Set(dayKeys);
  const byUser = new Map<string, UnitAvailabilityRow[]>();
  for (const row of rows) {
    // TENTATIVE counts as nothing declared, as it does for callouts.
    if (row.status === "TENTATIVE") continue;
    byUser.set(row.userId, [...(byUser.get(row.userId) ?? []), row]);
  }

  // Each day's instants are worked out once, not once per person.
  const days = new Map<string, { start: Date; end: Date; windows: { startsAt: Date; endsAt: Date }[] }>();
  const dayInfo = (key: string) => {
    let info = days.get(key);
    if (!info) {
      info = {
        start: hospitalInstant(key),
        end: hospitalInstant(addDaysToKey(key, 1)),
        windows: templates.map((t) => ({
          startsAt: hospitalInstant(key, t.startMinute),
          endsAt: hospitalInstant(
            key,
            t.endMinute + (endsNextDay(t.startMinute, t.endMinute) ? MINUTES_PER_DAY : 0)
          ),
        })),
      };
      days.set(key, info);
    }
    return info;
  };

  const out = new Map<string, Map<string, DayAvailability>>();
  for (const [userId, theirs] of Array.from(byUser)) {
    // Only days a row touches, plus the day before: its night shift can run into the row.
    const touched = new Set<string>();
    for (const r of theirs) {
      const last = hospitalDate(new Date(r.endsAt.getTime() - 1));
      for (const key of dayKeysBetween(addDaysToKey(hospitalDate(r.startsAt), -1), last)) {
        if (inRange.has(key)) touched.add(key);
      }
    }
    const byDay = new Map<string, DayAvailability>();
    for (const key of Array.from(touched)) {
      const { start, end, windows } = dayInfo(key);
      const marks = windows.map((w): AvailabilityMark => {
        const touching = theirs.filter((r) => r.startsAt < w.endsAt && r.endsAt > w.startsAt);
        if (touching.some((r) => r.status === "UNAVAILABLE")) return "UNAVAILABLE";
        return touching.length > 0 && availabilityCovers(touching, w) ? "AVAILABLE" : "NONE";
      });
      const onDay = theirs
        .filter((r) => r.startsAt < end && r.endsAt > start)
        .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
      if (onDay.length === 0 && marks.every((m) => m === "NONE")) continue;
      byDay.set(key, {
        marks,
        label: onDay.length
          ? onDay.map((r) => rowLabel(r, key, start, end)).join(", ")
          : "not available for part of the night shift",
      });
    }
    if (byDay.size > 0) out.set(userId, byDay);
  }
  return out;
}
