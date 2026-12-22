"use client";

import { cn } from "@/lib/utils";
import type { DraftPreview } from "@/lib/schedule-planner/load";
import { draftNeedRows } from "@/lib/schedule-planner/needs";
import { formatDayKey } from "@/lib/staffing/audit";
import { activeTemplates } from "@/lib/staffing/templates";
import { buildUnitRows, shiftCode, shiftsByMemberDay } from "@/lib/unit-schedule/grid";
import { monthLabel } from "@/lib/unit-schedule/month";
import { CountLegend } from "@/features/unit-schedule/grid-parts";
import { UnitMonthTable } from "@/features/unit-schedule/month-table";
import { CHIP, CHIP_TONE, DraftMonths, plural, ShiftLegend, ShortSummary } from "./draft-parts";

/** A draft schedule to look at, not change: who is on which day, and what is still short. */
export function DraftView({ preview, hrefBase }: { preview: DraftPreview; hrefBase: string }) {
  const { unit, months, draft } = preview;
  const codeById = new Map(unit.templates.map((t) => [t.id, t.code]));
  const draftByCell = new Map(draft.map((d) => [`${d.userId}|${d.date}`, d]));
  const live = shiftsByMemberDay(
    unit.shifts.map((s) => ({ ...s, startsAt: new Date(s.startsAt), endsAt: new Date(s.endsAt) }))
  );
  const needRows = draftNeedRows(unit, draft);

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <DraftMonths months={months} current={unit.month} hrefBase={hrefBase} />
        <p className="text-sm text-neutral-600">Draft, {plural(draft.length, "shift")}. It can still change before it is published.</p>
      </div>
      <ShortSummary month={unit.month} today={unit.today} needRows={needRows} />
      <UnitMonthTable
        label={`${unit.department.name} draft for ${monthLabel(unit.month)}`}
        dayKeys={unit.dayKeys}
        today={unit.today}
        rows={buildUnitRows(unit.members)}
        templates={activeTemplates(unit.templates, unit.department.shiftPattern)}
        needRows={needRows}
        renderCell={(member, date) => {
          const planned = draftByCell.get(`${member.userId}|${date}`);
          const chips = [
            ...(live.get(member.userId)?.get(date) ?? []).map((s) => ({
              code: shiftCode(s, unit.templates).code,
              tone: "LIVE" as const,
            })),
            ...(planned
              ? [
                  {
                    code: codeById.get(planned.templateId) ?? "?",
                    tone: planned.fromRotation ? ("ROTATION" as const) : ("ADDED" as const),
                  },
                ]
              : []),
          ];
          return (
            <td
              key={date}
              className={cn(
                "border-b border-r border-neutral-100 p-0.5",
                date === unit.today && "bg-primary-50/70",
                date < unit.today && "bg-neutral-50"
              )}
            >
              <span className="flex h-10 w-full flex-col items-center justify-center gap-0.5 overflow-hidden">
                {chips.length > 0 && (
                  <span className="sr-only">
                    {member.name}, {formatDayKey(date)}:
                  </span>
                )}
                {chips.map((c, i) => (
                  <span key={i} className={cn(CHIP, CHIP_TONE[c.tone])}>
                    {c.code}
                  </span>
                ))}
              </span>
            </td>
          );
        }}
      />
      <ShiftLegend tones={["ROTATION", "ADDED", "LIVE"]} />
      <CountLegend editable={false} />
    </>
  );
}
