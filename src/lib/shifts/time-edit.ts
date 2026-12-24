/**
 * Changing the hours of a shift someone is on: why, what to log, and which
 * hours nobody covers any more. PURE: `now` is an input.
 */
import { coverShiftWindow } from "@/lib/sick-call/rules";
import { formatShiftRange } from "@/lib/utils";

export const TIME_EDIT_REASONS = [
  { value: "LEFT_EARLY", label: "Left early" },
  { value: "EMERGENCY", label: "Left for an emergency" },
  { value: "STARTED_LATE", label: "Started late" },
  { value: "STAYED_LATE", label: "Stayed late" },
  { value: "CORRECTION", label: "Correcting a mistake" },
  { value: "OTHER", label: "Other" },
] as const;

export type TimeEditReason = (typeof TIME_EDIT_REASONS)[number]["value"];

export const TIME_EDIT_NOTE_MAX = 300;

export const TIME_EDIT_MESSAGES = {
  reasonRequired: "Pick a reason",
  noteRequired: "Say why in the note",
  unchanged: "These are already the shift's hours",
} as const;

export interface Hours {
  startsAt: Date;
  endsAt: Date;
}

/** The activity line, which the daily log shows too. */
export function timeEditDetails(before: Hours, after: Hours, reason: TimeEditReason | null, note: string): string {
  const change = `Time changed from ${formatShiftRange(before.startsAt, before.endsAt)} to ${formatShiftRange(after.startsAt, after.endsAt)}.`;
  const label = reason && reason !== "OTHER" ? TIME_EDIT_REASONS.find((r) => r.value === reason)?.label : null;
  const why = [label, note].filter(Boolean).join(": ");
  return why ? `${change} Reason: ${why}` : change;
}

/** Whether the new hours reach outside the old ones. Only then can they collide with anything new. */
export function addsHours(before: Hours, after: Hours): boolean {
  return after.startsAt < before.startsAt || after.endsAt > before.endsAt;
}

/** A shorter gap isn't worth a callout. */
const MIN_UNCOVERED_MS = 30 * 60_000;

/**
 * The hours that were on the shift, no longer are, and can still be worked.
 * One already under way starts at the next quarter hour, like a sick-call cover.
 */
export function uncoveredHours(before: Hours, after: Hours, now: Date): Hours[] {
  const earlier = (a: Date, b: Date) => (a < b ? a : b);
  const later = (a: Date, b: Date) => (a > b ? a : b);
  return [
    { startsAt: before.startsAt, endsAt: earlier(after.startsAt, before.endsAt) },
    { startsAt: later(after.endsAt, before.startsAt), endsAt: before.endsAt },
  ].flatMap((gap) => {
    const left = gap.endsAt > gap.startsAt ? coverShiftWindow(gap, now) : null;
    return left && left.endsAt.getTime() - left.startsAt.getTime() >= MIN_UNCOVERED_MS ? [left] : [];
  });
}
