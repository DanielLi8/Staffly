"use client";

import { useMemo, useState } from "react";
import { Copy, Eraser } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ScrollAreaX } from "@/components/ui/scroll-area-x";
import { cn } from "@/lib/utils";
import { formatDayKey } from "@/lib/staffing/audit";
import {
  DEFAULT_ROTATION_WEEKS,
  MAX_ROTATION_WEEKS,
  MIN_ROTATION_WEEKS,
  rotationWeekOn,
  startsOnForWeek,
} from "@/lib/schedule-planner/rotation";
import type { PlannerRotation } from "@/lib/schedule-planner/load";
import type { UnitScheduleMember, UnitScheduleTemplate } from "@/lib/unit-schedule/load";
import { DialogShell } from "@/features/unit-schedule/dialog-shell";
import { BrushChip } from "@/features/unit-schedule/grid-parts";

const OFF = "OFF";
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export interface RotationDraft {
  weeks: number;
  startsOn: string;
  days: { dayIndex: number; templateId: string }[];
}

const selectClass =
  "h-10 rounded-md border border-neutral-300 bg-white px-2 text-base focus-visible:border-primary-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 sm:text-sm";

/**
 * Edit one person's normal rotation: how many weeks it runs, which week the
 * schedule opens on, and the shift on each day. Saving with every day off
 * removes the rotation.
 */
export function RotationDialog({
  member,
  rotation,
  others,
  templates,
  openingSunday,
  hasDraft,
  saving,
  error,
  onCancel,
  onSave,
}: {
  member: UnitScheduleMember;
  rotation: PlannerRotation | null;
  /** Everyone else's rotations, to copy from. */
  others: { name: string; rotation: PlannerRotation }[];
  /** The unit's shift types, its usual pattern first. */
  templates: UnitScheduleTemplate[];
  /** Sunday of the week the schedule being planned opens in. */
  openingSunday: string;
  hasDraft: boolean;
  saving: boolean;
  error: string | null;
  onCancel: () => void;
  onSave: (draft: RotationDraft) => void;
}) {
  const [weeks, setWeeks] = useState(rotation?.weeks ?? DEFAULT_ROTATION_WEEKS);
  const [openingWeek, setOpeningWeek] = useState(rotation ? rotationWeekOn(rotation, openingSunday) : 1);
  const [days, setDays] = useState<ReadonlyMap<number, string>>(
    () => new Map(rotation?.days.map((d) => [d.dayIndex, d.templateId]))
  );
  const [brush, setBrush] = useState(templates[0]?.id ?? OFF);
  const codes = useMemo(() => new Map(templates.map((t) => [t.id, t.code])), [templates]);

  const inRange = Array.from(days).filter(([i]) => i < weeks * 7);
  const changeWeeks = (n: number) => {
    setWeeks(n);
    setOpeningWeek((w) => Math.min(w, n));
  };
  const tap = (index: number) =>
    setDays((prev) => {
      const next = new Map(prev);
      if (brush === OFF || prev.get(index) === brush) next.delete(index);
      else next.set(index, brush);
      return next;
    });
  const repeatFirstWeek = () =>
    setDays((prev) => {
      const next = new Map<number, string>();
      for (let i = 0; i < weeks * 7; i++) {
        const t = prev.get(i % 7);
        if (t) next.set(i, t);
      }
      return next;
    });
  const copyFrom = (userId: string) => {
    const source = others.find((o) => o.rotation.userId === userId)?.rotation;
    if (!source) return;
    setWeeks(source.weeks);
    setOpeningWeek(rotationWeekOn(source, openingSunday));
    setDays(new Map(source.days.map((d) => [d.dayIndex, d.templateId])));
  };

  const removing = inRange.length === 0;
  return (
    <DialogShell
      titleId="rotation-dialog-title"
      title={`${member.name}'s rotation`}
      subtitle="The normal pattern that repeats. New schedules are filled in from it."
      onClose={onCancel}
      wide
    >
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <label className="grid gap-1 text-sm font-medium text-neutral-700">
          Repeats every
          <select className={selectClass} value={weeks} onChange={(e) => changeWeeks(Number(e.target.value))}>
            {Array.from({ length: MAX_ROTATION_WEEKS - MIN_ROTATION_WEEKS + 1 }, (_, i) => i + MIN_ROTATION_WEEKS).map((n) => (
              <option key={n} value={n}>
                {n === 1 ? "1 week" : `${n} weeks`}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm font-medium text-neutral-700">
          Week of {formatDayKey(openingSunday)} is
          <select className={selectClass} value={openingWeek} onChange={(e) => setOpeningWeek(Number(e.target.value))}>
            {Array.from({ length: weeks }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                Week {n}
              </option>
            ))}
          </select>
        </label>
        {others.length > 0 && (
          <label className="grid gap-1 text-sm font-medium text-neutral-700">
            Copy from
            <select className={selectClass} value="" onChange={(e) => copyFrom(e.target.value)}>
              <option value="">Choose a person</option>
              {others.map((o) => (
                <option key={o.rotation.userId} value={o.rotation.userId}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <div role="radiogroup" aria-label="What a tap on a day sets" className="flex flex-wrap items-center gap-2">
        {templates.map((t) => (
          <BrushChip key={t.id} template={t} selected={brush === t.id} onSelect={() => setBrush(t.id)} />
        ))}
        <button
          type="button"
          role="radio"
          aria-checked={brush === OFF}
          onClick={() => setBrush(OFF)}
          className={cn(
            "inline-flex h-10 items-center gap-1.5 rounded-full border px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500",
            brush === OFF
              ? "border-neutral-900 bg-neutral-900 text-white"
              : "border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-50"
          )}
        >
          <Eraser className="h-4 w-4" aria-hidden />
          Off
        </button>
      </div>

      <ScrollAreaX label={`${member.name}'s rotation`}>
        <table className="w-full min-w-[440px] table-fixed border-separate border-spacing-1 text-sm">
          <thead>
            <tr>
              <th scope="col" className="w-16 text-left text-xs font-medium text-neutral-600">
                Week
              </th>
              {WEEKDAYS.map((d) => (
                <th key={d} scope="col" className="text-center text-xs font-medium text-neutral-600">
                  <abbr title={d} className="no-underline">
                    {d.slice(0, 3)}
                  </abbr>
                </th>
              ))}
              <th scope="col" className="w-20 text-right text-xs font-medium text-neutral-600">
                Shifts
              </th>
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: weeks }, (_, w) => (
              <tr key={w}>
                <th scope="row" className="text-left text-sm font-medium tabular-nums text-neutral-800">
                  {w + 1}
                </th>
                {WEEKDAYS.map((name, d) => {
                  const index = w * 7 + d;
                  const code = codes.get(days.get(index) ?? "");
                  return (
                    <td key={name}>
                      <button
                        type="button"
                        onClick={() => tap(index)}
                        aria-label={`Week ${w + 1} ${name}: ${code ?? "off"}`}
                        className={cn(
                          "flex h-10 w-full items-center justify-center rounded-md border text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500",
                          code
                            ? "border-primary-700 bg-primary-700 text-white"
                            : cn("border-neutral-200 hover:bg-primary-50", d === 0 || d === 6 ? "bg-neutral-100" : "bg-white")
                        )}
                      >
                        {code}
                      </button>
                    </td>
                  );
                })}
                <td className="pr-1 text-right tabular-nums text-neutral-700">
                  {inRange.filter(([i]) => Math.floor(i / 7) === w).length}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollAreaX>
      {weeks > 1 && (
        <Button type="button" variant="ghost" size="sm" onClick={repeatFirstWeek} className="-ml-2">
          <Copy className="h-4 w-4" aria-hidden />
          Copy week 1 to every week
        </Button>
      )}

      {hasDraft && (
        <p className="text-sm text-neutral-600">
          Saving redraws {member.name}&apos;s rotation shifts in the draft. Shifts you added by hand stay.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm font-medium text-accent-700">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="button"
          loading={saving}
          disabled={removing && !rotation}
          onClick={() =>
            onSave({
              weeks,
              startsOn: startsOnForWeek(openingSunday, openingWeek),
              days: inRange.map(([dayIndex, templateId]) => ({ dayIndex, templateId })),
            })
          }
        >
          {removing && rotation ? "Remove rotation" : "Save rotation"}
        </Button>
      </div>
    </DialogShell>
  );
}
