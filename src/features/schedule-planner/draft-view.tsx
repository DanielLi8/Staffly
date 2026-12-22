"use client";

import { cn } from "@/lib/utils";
import type { DraftPreview } from "@/lib/schedule-planner/load";
import { draftNeedRows } from "@/lib/schedule-planner/needs";
import { inPlan } from "@/lib/schedule-planner/span";
import { formatDayKey } from "@/lib/staffing/audit";
import { activeTemplates } from "@/lib/staffing/templates";
import { buildUnitRows, shiftsByMemberDay } from "@/lib/unit-schedule/grid";
import { startsNewWeek } from "@/lib/unit-schedule/period";
import { CountLegend } from "@/features/unit-schedule/grid-parts";
import { UnitMonthTable, WEEK_LINE } from "@/features/unit-schedule/month-table";
import {
  DraftNav,
  liveShiftText,
  plural,
  ShiftChip,
  ShiftLegend,
  ShortSummary,
  templateText,
  type ChipTone,
  type ShiftText,
} from "./draft-parts";

/** A draft schedule to look at, not change: who is on which day, and what is still short. */
export function DraftView({ preview, hrefBase }: { preview: DraftPreview; hrefBase: string }) {
  const { unit, plan, draft } = preview;
  const wide = !plan.span.month;
  const templateById = new Map(unit.templates.map((t) => [t.id, t]));
  const draftByCell = new Map(draft.map((d) => [`${d.userId}|${d.date}`, d]));
  const live = shiftsByMemberDay(
    unit.shifts.map((s) => ({ ...s, startsAt: new Date(s.startsAt), endsAt: new Date(s.endsAt) }))
  );
  const needRows = draftNeedRows(unit, draft);

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <DraftNav months={plan.months} span={plan.span} hrefBase={hrefBase} />
        <p className="text-sm text-neutral-600">Draft, {plural(draft.length, "shift")}. It can still change before it is published.</p>
      </div>
      <ShortSummary plan={plan} today={unit.today} needRows={needRows} />
      <UnitMonthTable
        label={`${unit.department.name} draft for ${plan.span.label}`}
        wide={wide}
        dayKeys={unit.dayKeys}
        today={unit.today}
        rows={buildUnitRows(unit.members)}
        templates={activeTemplates(unit.templates, unit.department.shiftPattern)}
        needRows={needRows}
        renderCell={(member, date) => {
          const planned = draftByCell.get(`${member.userId}|${date}`);
          const chips: { text: ShiftText; tone: ChipTone }[] = (live.get(member.userId)?.get(date) ?? []).map((s) => ({
            text: liveShiftText(s, unit.templates),
            tone: "LIVE",
          }));
          if (planned) {
            chips.push({
              text: templateText(templateById.get(planned.templateId)),
              tone: planned.fromRotation ? "ROTATION" : "ADDED",
            });
          }
          return (
            <td
              key={date}
              className={cn(
                "border-b border-r border-neutral-100 p-0.5",
                date === unit.today && "bg-primary-50/70",
                (date < unit.today || !inPlan(plan, date)) && "bg-neutral-100",
                wide && startsNewWeek(unit.dayKeys, date) && WEEK_LINE
              )}
            >
              <span
                className={cn(
                  "flex w-full flex-col items-center justify-center gap-0.5 overflow-hidden",
                  wide ? "min-h-[3rem]" : "h-10"
                )}
              >
                {chips.length > 0 && (
                  <span className="sr-only">
                    {member.name}, {formatDayKey(date)}:
                  </span>
                )}
                {chips.map((c, i) => (
                  <ShiftChip key={i} text={c.text} tone={c.tone} wide={wide} />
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
