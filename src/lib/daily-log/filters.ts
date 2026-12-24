import { addDaysToKey } from "@/lib/timezone";

/** The daily log's URL filters. PURE: bad values fall back instead of failing the page. */
export interface DailyLogFilters {
  /** The hospital day shown, `yyyy-MM-dd`. */
  day: string;
  /** One scheduler or manager's id; "" = everyone. */
  personId: string;
  departmentId: string;
}

type SearchParams = Record<string, string | string[] | undefined>;

const text = (params: SearchParams, key: string) => {
  const value = params[key];
  return (typeof value === "string" ? value : "").trim();
};

/** `today` is what an unreadable or future day falls back to. */
export function parseDailyLogFilters(params: SearchParams, today: string): DailyLogFilters {
  const day = text(params, "day");
  const real = /^\d{4}-\d{2}-\d{2}$/.test(day) && addDaysToKey(day, 0) === day && day <= today;
  return { day: real ? day : today, personId: text(params, "person"), departmentId: text(params, "department") };
}

export function dailyLogHref(filters: DailyLogFilters, change: Partial<DailyLogFilters> = {}): string {
  const f = { ...filters, ...change };
  const query = new URLSearchParams({ day: f.day });
  if (f.personId) query.set("person", f.personId);
  if (f.departmentId) query.set("department", f.departmentId);
  return `/admin/daily-log?${query}`;
}
