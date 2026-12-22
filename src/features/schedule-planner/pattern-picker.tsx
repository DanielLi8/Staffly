"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { buildPattern, daysPresets, workingDaysOf } from "@/lib/schedule-planner/pattern";
import type { RotationDay } from "@/lib/schedule-planner/rotation";
import { templateDisplayName, templateDurationMinutes } from "@/lib/staffing/templates";
import type { UnitScheduleTemplate } from "@/lib/unit-schedule/load";

/** Keep the days already set in weeks 1 and 2, and only lay the shifts over them. */
const OWN_DAYS = "OWN";
const WEEKS_EACH = [1, 2, 3, 4, 6];

const selectClass =
  "h-10 rounded-md border border-neutral-300 bg-white px-2 text-base focus-visible:border-primary-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 sm:text-sm";

/**
 * Built-in rotation templates: tap the shifts someone works in the order they
 * take them, pick the days, and the whole pattern is laid out at once.
 */
export function PatternPicker({
  templates,
  current,
  onApply,
}: {
  templates: UnitScheduleTemplate[];
  /** The pattern on screen: its length and working day indexes. */
  current: { weeks: number; days: number[] };
  onApply: (pattern: { weeks: number; days: RotationDay[] }) => void;
}) {
  const [picked, setPicked] = useState<string[]>(() => (templates[0] ? [templates[0].id] : []));
  const [weeksEach, setWeeksEach] = useState(2);
  const [daysKey, setDaysKey] = useState<string | null>(null);

  const first = templates.find((t) => t.id === picked[0]);
  const presets = daysPresets(first ? templateDurationMinutes(first.startMinute, first.endMinute) : 0, picked.length);
  const ownDays = workingDaysOf(current.days, current.weeks);
  const hasOwnDays = ownDays.some((d) => d.length > 0);
  // The choice falls back to the first preset when the shift length changes what is on offer.
  const chosen = daysKey === OWN_DAYS && hasOwnDays ? OWN_DAYS : (presets.find((p) => p.key === daysKey) ?? presets[0]).key;
  const days = chosen === OWN_DAYS ? ownDays : presets.find((p) => p.key === chosen)!.days;
  const pattern = buildPattern({ templateIds: picked, weeksEach, days });

  const toggle = (id: string) => setPicked((prev) => (prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id]));

  return (
    <fieldset className="space-y-3 rounded-xl border border-neutral-200 bg-neutral-50 p-3">
      <legend className="px-1 text-sm font-semibold text-neutral-900">Start from a template</legend>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Shifts they work, in order">
        {templates.map((t) => {
          const order = picked.indexOf(t.id);
          return (
            <button
              key={t.id}
              type="button"
              aria-pressed={order >= 0}
              onClick={() => toggle(t.id)}
              className={cn(
                "inline-flex h-10 items-center gap-1.5 rounded-full border px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500",
                order >= 0
                  ? "border-primary-700 bg-primary-700 text-white"
                  : "border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-50"
              )}
            >
              {picked.length > 1 && order >= 0 && <span className="tabular-nums">{order + 1}.</span>}
              {templateDisplayName(t)}
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid min-w-0 gap-1 text-sm font-medium text-neutral-700">
          Days they work
          <select className={selectClass} value={chosen} onChange={(e) => setDaysKey(e.target.value)}>
            {presets.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
            {hasOwnDays && <option value={OWN_DAYS}>Same days as weeks 1 and 2 below</option>}
          </select>
        </label>
        {picked.length > 1 && (
          <label className="grid gap-1 text-sm font-medium text-neutral-700">
            Change shift every
            <select className={selectClass} value={weeksEach} onChange={(e) => setWeeksEach(Number(e.target.value))}>
              {WEEKS_EACH.map((n) => (
                <option key={n} value={n}>
                  {n === 1 ? "week" : `${n} weeks`}
                </option>
              ))}
            </select>
          </label>
        )}
        <Button type="button" variant="outline" disabled={!pattern} onClick={() => pattern && onApply(pattern)}>
          Use this template
        </Button>
      </div>
      {!pattern && (
        <p className="text-sm text-neutral-600">
          {picked.length === 0 ? "Tap at least one shift." : "That is longer than 12 weeks. Change shift more often or pick fewer shifts."}
        </p>
      )}
    </fieldset>
  );
}
