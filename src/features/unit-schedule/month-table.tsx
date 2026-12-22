"use client";

import { Fragment, useEffect, useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { dayKeyToLocalDate } from "@/lib/timezone";
import { ScrollAreaX } from "@/components/ui/scroll-area-x";
import { STAFFING_ROLE_LABEL, STAFFING_ROLE_NAME } from "@/lib/staffing/roles";
import { formatTemplateRange } from "@/lib/staffing/templates";
import type { NeedRow } from "@/lib/staffing/needs";
import { formatDayKey } from "@/lib/staffing/audit";
import type { UnitRow } from "@/lib/unit-schedule/grid";
import type { UnitScheduleMember, UnitScheduleTemplate } from "@/lib/unit-schedule/load";
import { CountCell } from "./grid-parts";
import type { NeedEditTarget } from "./need-editor";

const WEEKDAY_LETTER = ["S", "M", "T", "W", "T", "F", "S"];

/**
 * One month of one unit: staff grouped by role down the side, days across,
 * and a scheduled / needed row per shift and role below. The caller draws the
 * cells (`renderCell` returns a `<td>` with a key).
 */
export function UnitMonthTable({
  label,
  dayKeys,
  today,
  rows,
  templates,
  needRows,
  onEditNeed,
  renderCell,
  renderName,
}: {
  label: string;
  dayKeys: string[];
  today: string;
  rows: UnitRow<UnitScheduleMember>[];
  /** The unit's active templates, in display order. */
  templates: UnitScheduleTemplate[];
  needRows: NeedRow<UnitScheduleTemplate>[];
  /** Omit to show the needed numbers read-only. */
  onEditNeed?: (target: NeedEditTarget) => void;
  renderCell: (member: UnitScheduleMember, day: string) => ReactNode;
  renderName?: (member: UnitScheduleMember) => ReactNode;
}) {
  const firstDay = dayKeys[0];
  // On a phone the month scrolls sideways; open it on today, not on the 1st.
  const gridRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const todayHeader = gridRef.current?.querySelector<HTMLElement>("[data-today]");
    const scroller = todayHeader?.closest<HTMLElement>(".overflow-x-auto");
    if (!todayHeader || !scroller) return;
    const staffCol = scroller.querySelector<HTMLElement>("thead th")?.offsetWidth ?? 0;
    scroller.scrollLeft = Math.max(0, todayHeader.offsetLeft - staffCol - todayHeader.offsetWidth);
  }, [firstDay]);

  const colCount = dayKeys.length + 1;

  return (
    <div ref={gridRef}>
      <ScrollAreaX
        label={label}
        className="card-base overflow-hidden [--staff-col:120px] sm:[--staff-col:184px]"
      >
        <table
          className="w-full table-fixed border-separate border-spacing-0 text-sm"
          style={{
            minWidth: `calc(var(--staff-col) + ${dayKeys.length} * 38px)`,
          }}
        >
          <colgroup>
            <col style={{ width: "var(--staff-col)" }} />
            {dayKeys.map((d) => (
              <col key={d} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th
                scope="col"
                className="sticky left-0 z-20 border-b border-r border-neutral-200 bg-neutral-50 px-3 py-2 text-left text-xs font-medium text-neutral-600"
              >
                Staff
              </th>
              {dayKeys.map((d) => {
                const date = dayKeyToLocalDate(d);
                const weekend = date.getDay() === 0 || date.getDay() === 6;
                const isToday = d === today;
                return (
                  <th
                    key={d}
                    scope="col"
                    aria-label={formatDayKey(d)}
                    data-today={isToday || undefined}
                    className={cn(
                      "border-b border-neutral-200 px-0 py-1.5 text-center font-normal",
                      isToday ? "bg-primary-100" : weekend ? "bg-neutral-100" : "bg-neutral-50"
                    )}
                  >
                    <span
                      className={cn("block text-2xs", isToday ? "font-semibold text-primary-800" : "text-neutral-600")}
                    >
                      {WEEKDAY_LETTER[date.getDay()]}
                    </span>
                    <span
                      className={cn(
                        "block text-sm tabular-nums",
                        isToday ? "font-bold text-primary-900" : "font-semibold text-neutral-900"
                      )}
                    >
                      {date.getDate()}
                    </span>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={colCount} className="px-4 py-8 text-center text-sm text-neutral-600">
                  Nobody is on this unit&apos;s roster yet.
                </td>
              </tr>
            )}
            {rows.map((row, i) => {
              const groupStart = i === 0 || rows[i - 1].role !== row.role;
              return (
                <Fragment key={row.member.userId}>
                  {groupStart && (
                    <tr>
                      <th
                        scope="colgroup"
                        colSpan={colCount}
                        className="border-b border-neutral-200 bg-white px-3 pb-1 pt-3 text-left text-xs font-semibold text-neutral-700"
                      >
                        <span className="sticky left-3">
                          {row.role ? STAFFING_ROLE_NAME[row.role] : "Other positions"}
                        </span>
                      </th>
                    </tr>
                  )}
                  <tr>
                    <th
                      scope="row"
                      className="sticky left-0 z-10 border-b border-r border-neutral-100 bg-white px-3 py-1 text-left font-normal"
                    >
                      {renderName ? renderName(row.member) : <MemberName member={row.member} role={row.role} />}
                    </th>
                    {dayKeys.map((d) => renderCell(row.member, d))}
                  </tr>
                </Fragment>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th
                scope="colgroup"
                colSpan={colCount}
                className="border-y border-neutral-200 bg-neutral-50 px-3 py-2 text-left text-sm font-semibold text-neutral-900"
              >
                <span className="sticky left-3">Scheduled / needed</span>
              </th>
            </tr>
            {templates.map((template) => (
              <Fragment key={template.id}>
                <tr>
                  <th
                    scope="colgroup"
                    colSpan={colCount}
                    className="bg-white px-3 pb-0.5 pt-2 text-left text-xs font-normal text-neutral-600"
                  >
                    <span className="sticky left-3">
                      <span className="font-semibold text-neutral-800">{template.label}</span>{" "}
                      <span className="tabular-nums">{formatTemplateRange(template)}</span>
                    </span>
                  </th>
                </tr>
                {needRows
                  .filter((r) => r.template.id === template.id)
                  .map((r) => (
                    <tr key={r.role}>
                      <th
                        scope="row"
                        className="sticky left-0 z-10 border-r border-neutral-100 bg-white px-3 py-0.5 text-left text-sm font-medium text-neutral-700"
                      >
                        {STAFFING_ROLE_LABEL[r.role]}
                        {r.role === "PSW" && <span className="text-2xs font-normal text-neutral-600"> (aide)</span>}
                      </th>
                      {dayKeys.map((d) => {
                        const cell = r.cells.get(d)!;
                        return (
                          <CountCell
                            key={d}
                            cell={cell}
                            label={`${template.label} ${STAFFING_ROLE_LABEL[r.role]} on ${formatDayKey(d)}`}
                            editable={!!onEditNeed && d >= today}
                            today={d === today}
                            onEdit={() => onEditNeed?.({ template, role: r.role, date: d, cell })}
                          />
                        );
                      })}
                    </tr>
                  ))}
              </Fragment>
            ))}
          </tfoot>
        </table>
      </ScrollAreaX>
    </div>
  );
}

/** Name, position and tags, as the row header shows them. */
export function MemberName({ member, role }: Pick<UnitRow<UnitScheduleMember>, "member" | "role">) {
  return (
    <>
      <span className="block truncate text-sm font-medium text-neutral-900" title={member.name}>
        {member.name}
      </span>
      <span className="block truncate text-2xs text-neutral-600">
        {[
          role ? STAFFING_ROLE_LABEL[role] : member.position,
          member.isTeamLead && "Lead",
        ]
          .filter(Boolean)
          .join(", ") || member.title}
        {!member.onRoster && ", float"}
      </span>
    </>
  );
}
