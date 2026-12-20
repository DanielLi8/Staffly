/**
 * The month the unit schedule entry grid shows. PURE: no DB, no clock (the
 * caller passes today's hospital day key).
 *
 * A month is a `yyyy-MM` key and its days are hospital day keys
 * (`yyyy-MM-dd`), the same key type every schedule view uses.
 */
import { addDaysToKey, dayKeysBetween } from "@/lib/timezone";

const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export function isMonthKey(value: unknown): value is string {
  return typeof value === "string" && MONTH_RE.test(value);
}

/** The `?month=` value when it is a real month, otherwise the month `todayKey` is in. */
export function parseMonthKey(raw: string | undefined, todayKey: string): string {
  return isMonthKey(raw) ? raw : todayKey.slice(0, 7);
}

/** `"2026-12"` shifted by `months` (negative goes back). */
export function addMonths(month: string, months: number): string {
  const [y, m] = month.split("-").map(Number);
  const index = y * 12 + (m - 1) + months;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

/** Every hospital day key in the month, first to last. */
export function monthDayKeys(month: string): string[] {
  const first = `${month}-01`;
  const last = addDaysToKey(`${addMonths(month, 1)}-01`, -1);
  return dayKeysBetween(first, last);
}

/** `"2026-12"` -> `"December 2026"`. */
export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return `${MONTH_NAMES[m - 1]} ${y}`;
}
