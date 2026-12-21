import { Fragment } from "react";
import Link from "next/link";
import { format } from "date-fns";
import { Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { hospitalDate } from "@/lib/timezone";
import { Avatar } from "@/components/ui/avatar";
import { EmptyState } from "@/components/ui/empty-state";
import type { GridShift, LocationScheduleRow } from "@/lib/location-schedule/grid";
import type { LocationScheduleNeeds } from "@/lib/location-schedule/load";
import { needStatus, type NeedCell, type NeedStatus } from "@/lib/staffing/needs";
import { STAFFING_ROLE_LABEL } from "@/lib/staffing/roles";
import { formatTemplateRange } from "@/lib/staffing/templates";
import { ScrollAreaX } from "@/components/ui/scroll-area-x";
import { OpenShiftChip, ShiftCell } from "./shift-cell";

const NO_ROSTER = (
  <EmptyState
    icon={Users}
    title="No roster members"
    description="No staff are assigned to this department yet."
  />
);

/** Today's column: a plum tint down the whole column, a stronger one on its header. */
const TODAY_HEAD = "bg-primary-100";
const TODAY_CELL = "bg-primary-50/70";

const COUNT_TONE: Record<NeedStatus, string> = {
  SHORT: "bg-accent-50 text-accent-700",
  MET: "bg-emerald-50 text-emerald-800",
  OVER: "bg-primary-50 text-primary-800",
  NONE: "text-neutral-500",
};

/**
 * The day/week Location Schedule grid: roster rows down the left, day
 * columns across the top, one `<ShiftCell>` per intersection, today's column
 * tinted. Above the roster, posted shifts nobody holds yet sit in an "Open
 * shifts" row; below it, the same needed-vs-scheduled counts as the unit
 * schedule entry grid, so a gap shows both as an open shift and as a short
 * count. `linkHref` is only passed for actors allowed to reach the shift
 * detail page (ADMIN) - everyone else gets plain, non-linking cells.
 */
export function LocationScheduleGrid({
  days,
  rows,
  today,
  openByDay,
  needs,
  linkHref,
}: {
  days: Date[];
  rows: LocationScheduleRow[];
  today: string;
  openByDay: Map<string, GridShift[]>;
  needs: LocationScheduleNeeds | null;
  linkHref?: (shift: GridShift) => string;
}) {
  if (rows.length === 0) return <div className="card-base">{NO_ROSTER}</div>;
  const keys = days.map((d) => hospitalDate(d));
  const anyOpen = keys.some((k) => (openByDay.get(k)?.length ?? 0) > 0);
  const full = { gridColumn: "1 / -1" };

  return (
    // Staff column narrows (and drops the avatar) below `sm` so a phone shows
    // more than one day column beside it; day columns scroll sideways.
    <ScrollAreaX
      label="Department schedule"
      className="card-base overflow-hidden [--staff-col:136px] [--day-col:124px] sm:[--staff-col:200px]"
    >
      <div
        className="grid"
        style={{ gridTemplateColumns: `var(--staff-col) repeat(${days.length}, minmax(var(--day-col), 1fr))` }}
      >
        <div className="sticky left-0 z-10 bg-neutral-50 border-b border-r border-neutral-200 px-3 py-2 text-xs font-medium text-neutral-600">
          Staff
        </div>
        {days.map((d, i) => {
          const isToday = keys[i] === today;
          return (
            <div
              key={keys[i]}
              aria-current={isToday ? "date" : undefined}
              className={cn("border-b border-neutral-200 px-2 py-2 text-center", isToday ? TODAY_HEAD : "bg-neutral-50/80")}
            >
              <p className={cn("text-xs font-medium", isToday ? "text-primary-800" : "text-neutral-600")}>
                {isToday ? "Today" : format(d, "EEE")}
              </p>
              <p className={cn("text-sm font-semibold tabular-nums", isToday ? "text-primary-900" : "text-neutral-900")}>
                {format(d, "MMM d")}
              </p>
            </div>
          );
        })}

        {anyOpen && (
          <>
            <div className="sticky left-0 z-10 flex items-center bg-white border-r border-b border-neutral-200 px-3 py-2">
              <p className="text-sm font-semibold text-accent-700">Open shifts</p>
            </div>
            {keys.map((k) => (
              <div key={k} className={cn("border-r border-b border-neutral-200 last:border-r-0 p-1 space-y-1", k === today && TODAY_CELL)}>
                {(openByDay.get(k) ?? []).map((s) => (
                  <OpenShiftChip key={s.id} shift={s} href={linkHref?.(s)} />
                ))}
              </div>
            ))}
          </>
        )}

        {rows.map((row) => (
          <GridRow key={row.member.userId} row={row} keys={keys} today={today} linkHref={linkHref} />
        ))}

        {needs && (
          <>
            <div style={full} className="border-b border-neutral-200 bg-neutral-50 px-3 py-2">
              <p className="sticky left-3 inline-block text-sm font-semibold text-neutral-900">Scheduled / needed</p>
            </div>
            {needs.templates.map((t) => (
              <Fragment key={t.id}>
                <div style={full} className="px-3 pb-0.5 pt-2">
                  <p className="sticky left-3 inline-block text-xs text-neutral-600">
                    <span className="font-semibold text-neutral-800">{t.label}</span>{" "}
                    <span className="whitespace-nowrap tabular-nums">{formatTemplateRange(t)}</span>
                  </p>
                </div>
                {needs.rows
                  .filter((r) => r.template.id === t.id)
                  .map((r) => (
                    <Fragment key={r.role}>
                      <div className="sticky left-0 z-10 flex items-center bg-white border-r border-neutral-100 px-3 py-0.5 text-sm font-medium text-neutral-700">
                        {STAFFING_ROLE_LABEL[r.role]}
                      </div>
                      {keys.map((k) => (
                        <div key={k} className={cn("px-1 py-0.5", k === today && TODAY_CELL)}>
                          <NeedCount cell={r.cells.get(k)!} label={`${t.label} ${STAFFING_ROLE_LABEL[r.role]}`} />
                        </div>
                      ))}
                    </Fragment>
                  ))}
              </Fragment>
            ))}
            <div style={full} className="h-1.5" aria-hidden />
          </>
        )}
      </div>
    </ScrollAreaX>
  );
}

function NeedCount({ cell, label }: { cell: NeedCell; label: string }) {
  const status = needStatus(cell);
  const short = Math.max(0, cell.needed - cell.scheduled);
  const detail =
    status === "NONE"
      ? ""
      : status === "SHORT"
        ? cell.open > 0
          ? `${short} short, ${cell.open} open`
          : `${short} short`
        : status === "MET"
          ? "Covered"
          : `${cell.scheduled - cell.needed} over`;
  return (
    <p
      className={cn(
        "flex min-h-8 flex-wrap items-center justify-between gap-x-1 rounded px-2 py-1 text-2xs leading-tight tabular-nums",
        COUNT_TONE[status]
      )}
      aria-label={`${label}: ${cell.scheduled} scheduled of ${cell.needed} needed${cell.open ? `, ${cell.open} open` : ""}`}
    >
      <span className="font-semibold">{status === "NONE" ? "-" : `${cell.scheduled}/${cell.needed}`}</span>
      <span>{detail}</span>
    </p>
  );
}

function GridRow({
  row,
  keys,
  today,
  linkHref,
}: {
  row: LocationScheduleRow;
  keys: string[];
  today: string;
  linkHref?: (shift: GridShift) => string;
}) {
  return (
    <>
      <div className="sticky left-0 z-10 bg-white border-r border-b border-neutral-100 px-3 py-2 flex items-center gap-2 min-w-0">
        <Avatar name={row.member.name} src={row.member.image} size="sm" className="hidden sm:inline-flex" />
        <div className="min-w-0">
          <p className="text-sm font-medium leading-tight text-neutral-900 break-words">{row.member.name}</p>
          <p className="text-2xs text-neutral-500 break-words">{row.member.title}</p>
        </div>
      </div>
      {keys.map((key) => (
        <div key={key} className={cn("border-r border-b border-neutral-100 last:border-r-0", key === today && TODAY_CELL)}>
          <ShiftCell shifts={row.cellsByDay.get(key) ?? []} linkHref={linkHref} />
        </div>
      ))}
    </>
  );
}

/**
 * The month view for a multi-person roster: a literal 30-rows x 30-columns
 * table of full shift labels is unusable, so month renders a denser
 * per-day shift-count heatmap instead - narrow columns (one per day of the
 * month, horizontally scrollable) showing just a count badge, which links
 * through to the day view for that date so a scheduler can drill in. 0
 * shifts renders a subtle dash; 2+ shifts get the same warning tint used by
 * the day/week `ShiftCell` to flag a likely double-booking. Below the roster,
 * one row counts each day's open shifts and one sums how many people short
 * it is across every shift and role (the day view breaks it down).
 */
export function LocationScheduleMonthHeatmap({
  days,
  rows,
  today,
  openByDay,
  needs,
  dayHref,
}: {
  days: Date[];
  rows: LocationScheduleRow[];
  today: string;
  openByDay: Map<string, GridShift[]>;
  needs: LocationScheduleNeeds | null;
  dayHref: (date: Date) => string;
}) {
  if (rows.length === 0) return <div className="card-base">{NO_ROSTER}</div>;
  const keys = days.map((d) => hospitalDate(d));
  const shortBy = (k: string) =>
    (needs?.rows ?? []).reduce((sum, r) => {
      const c = r.cells.get(k);
      return sum + (c ? Math.max(0, c.needed - c.scheduled) : 0);
    }, 0);

  return (
    <ScrollAreaX
      label="Department month schedule"
      className="card-base overflow-hidden [--staff-col:136px] sm:[--staff-col:180px]"
    >
      <div
        className="grid min-w-max"
        style={{ gridTemplateColumns: `var(--staff-col) repeat(${days.length}, 32px)` }}
      >
        <div className="sticky left-0 z-10 bg-neutral-50 border-b border-r border-neutral-200 px-3 py-2 text-xs font-medium text-neutral-600">
          Staff
        </div>
        {days.map((d, i) => {
          const isToday = keys[i] === today;
          return (
            <div
              key={keys[i]}
              aria-current={isToday ? "date" : undefined}
              className={cn("border-b border-neutral-200 text-center py-2", isToday ? TODAY_HEAD : "bg-neutral-50/80")}
            >
              <p className={cn("text-2xs font-semibold tabular-nums", isToday ? "text-primary-900" : "text-neutral-600")}>
                {format(d, "d")}
              </p>
            </div>
          );
        })}

        {rows.map((row) => (
          <HeatmapRow key={row.member.userId} row={row} days={days} keys={keys} today={today} dayHref={dayHref} />
        ))}

        <SummaryRow
          label="Open shifts"
          days={days}
          keys={keys}
          today={today}
          value={(k) => openByDay.get(k)?.length ?? 0}
          tone="border border-dashed border-accent-300 bg-white text-accent-700"
          describe={(n, d) => `${n} open shift${n > 1 ? "s" : ""} on ${format(d, "MMMM d")}`}
          dayHref={dayHref}
        />
        {needs && (
          <SummaryRow
            label="People short"
            days={days}
            keys={keys}
            today={today}
            value={shortBy}
            tone="bg-accent-50 text-accent-700"
            describe={(n, d) => `${n} short across all shifts on ${format(d, "MMMM d")}`}
            dayHref={dayHref}
          />
        )}
      </div>
    </ScrollAreaX>
  );
}

function SummaryRow({
  label,
  days,
  keys,
  today,
  value,
  tone,
  describe,
  dayHref,
}: {
  label: string;
  days: Date[];
  keys: string[];
  today: string;
  value: (key: string) => number;
  tone: string;
  describe: (n: number, d: Date) => string;
  dayHref: (date: Date) => string;
}) {
  return (
    <>
      <div className="sticky left-0 z-10 bg-white border-r border-t border-neutral-200 px-3 py-1.5 flex items-center min-w-0">
        <p className="text-sm font-semibold leading-tight text-neutral-800">{label}</p>
      </div>
      {days.map((d, i) => {
        const n = value(keys[i]);
        return (
          <div
            key={keys[i]}
            className={cn("border-t border-neutral-200 flex items-center justify-center py-0.5", keys[i] === today && TODAY_CELL)}
          >
            {n === 0 ? (
              <span className="text-neutral-300 text-xs" aria-hidden>
                &ndash;
              </span>
            ) : (
              <Link
                href={dayHref(d)}
                title={describe(n, d)}
                aria-label={describe(n, d)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
              >
                <span className={cn("inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full px-1 text-2xs font-bold", tone)}>
                  {n}
                </span>
              </Link>
            )}
          </div>
        );
      })}
    </>
  );
}

function HeatmapRow({
  row,
  days,
  keys,
  today,
  dayHref,
}: {
  row: LocationScheduleRow;
  days: Date[];
  keys: string[];
  today: string;
  dayHref: (date: Date) => string;
}) {
  return (
    <>
      <div className="sticky left-0 z-10 bg-white border-r border-b border-neutral-100 px-3 py-1.5 flex items-center gap-2 min-w-0">
        <Avatar name={row.member.name} src={row.member.image} size="sm" className="hidden sm:inline-flex" />
        <p className="text-sm font-medium leading-tight text-neutral-900 break-words">{row.member.name}</p>
      </div>
      {days.map((d, i) => {
        const key = keys[i];
        const count = row.cellsByDay.get(key)?.length ?? 0;
        return (
          <div
            key={key}
            className={cn("border-b border-neutral-100 flex items-center justify-center py-0.5", key === today && TODAY_CELL)}
          >
            {count === 0 ? (
              <span className="text-neutral-200 text-xs" aria-hidden>
                &ndash;
              </span>
            ) : (
              <Link
                href={dayHref(d)}
                title={`${count} shift${count > 1 ? "s" : ""} on ${format(d, "MMM d")}`}
                aria-label={`${row.member.name}: ${count} shift${count > 1 ? "s" : ""} on ${format(d, "MMMM d")}`}
                className="group inline-flex h-8 w-8 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
              >
                <span
                  className={cn(
                    "inline-flex items-center justify-center w-5 h-5 rounded-full text-2xs font-bold transition-colors",
                    count > 1
                      ? "bg-amber-100 text-amber-800 ring-1 ring-amber-300 group-hover:bg-amber-200"
                      : "bg-primary-100 text-primary-800 group-hover:bg-primary-200"
                  )}
                >
                  {count}
                </span>
              </Link>
            )}
          </div>
        );
      })}
    </>
  );
}
