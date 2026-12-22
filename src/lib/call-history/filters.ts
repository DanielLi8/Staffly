/** The call history's URL filters. Pure: bad values fall back instead of failing the page. */
import type { Prisma } from "@prisma/client";
import { addDaysToKey, hospitalInstant } from "@/lib/timezone";

export type HistoryType = "all" | "sick" | "callout";

export interface HistoryFilters {
  type: HistoryType;
  /** Name of the person who called in sick or who took the shift. */
  name: string;
  departmentId: string;
  /** Hospital day keys (`yyyy-MM-dd`) bounding the shift's start day, both inclusive; "" = no bound. */
  from: string;
  to: string;
  page: number;
}

type SearchParams = Record<string, string | string[] | undefined>;

const NAME_MAX = 100;

function text(params: SearchParams, key: string): string {
  const value = params[key];
  return (typeof value === "string" ? value : "").trim();
}

/** A real calendar day, or "" (rejects "2026-02-31" as well as junk). */
function dayKey(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
  return addDaysToKey(value, 0) === value ? value : "";
}

export function parseHistoryFilters(params: SearchParams): HistoryFilters {
  const type = text(params, "type");
  const page = Number(text(params, "page"));
  return {
    type: type === "sick" || type === "callout" ? type : "all",
    name: text(params, "name").slice(0, NAME_MAX),
    departmentId: text(params, "department"),
    from: dayKey(text(params, "from")),
    to: dayKey(text(params, "to")),
    page: Number.isInteger(page) && page > 0 && page <= 10_000 ? page : 1,
  };
}

/** The URL for a set of filters, leaving out anything at its default. */
export function historyHref(filters: HistoryFilters, change: Partial<HistoryFilters> = {}): string {
  const f = { ...filters, ...change };
  const query = new URLSearchParams();
  if (f.type !== "all") query.set("type", f.type);
  if (f.name) query.set("name", f.name);
  if (f.departmentId) query.set("department", f.departmentId);
  if (f.from) query.set("from", f.from);
  if (f.to) query.set("to", f.to);
  if (f.page > 1) query.set("page", String(f.page));
  const qs = query.toString();
  return qs ? `/admin/call-history?${qs}` : "/admin/call-history";
}

export function hasNarrowingFilter(f: HistoryFilters): boolean {
  return Boolean(f.name || f.departmentId || f.from || f.to);
}

/** Department and shift-date bounds, shared by both kinds of entry. */
export function shiftFilterWhere(f: HistoryFilters): Prisma.ShiftWhereInput {
  return {
    ...(f.departmentId ? { departmentId: f.departmentId } : {}),
    ...(f.from || f.to
      ? {
          startsAt: {
            ...(f.from ? { gte: hospitalInstant(f.from) } : {}),
            ...(f.to ? { lt: hospitalInstant(addDaysToKey(f.to, 1)) } : {}),
          },
        }
      : {}),
  };
}

/** Every typed word must appear in the one person's name; null when nothing was typed. */
export function personWhere(name: string): Prisma.UserWhereInput | null {
  const words = name.split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  return { AND: words.map((word) => ({ name: { contains: word, mode: "insensitive" as const } })) };
}
