"use client";

import { useEffect, useLayoutEffect, useState } from "react";
import { Loader2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useModalPanel } from "@/lib/use-modal-panel";
import { hospitalTime } from "@/lib/timezone";
import { formatDayKey } from "@/lib/staffing/audit";
import { needStatus, type NeedCell } from "@/lib/staffing/needs";
import { formatTemplateRange, templateDisplayName } from "@/lib/staffing/templates";
import type { AvailabilityMark } from "@/lib/unit-schedule/availability";
import type { UnitShift } from "@/lib/unit-schedule/grid";
import type { UnitScheduleTemplate } from "@/lib/unit-schedule/load";

export interface PickerOption {
  template: UnitScheduleTemplate;
  /** What they declared for these hours. */
  mark: AvailabilityMark;
  /** The day's count for their role on this shift; null for a shift or role that isn't counted. */
  need: NeedCell | null;
}

const GAP = 6;
const EDGE = 12;

/**
 * What a tap on a day opens: the shifts this person can be put on, next to the
 * day that was tapped (a bottom sheet on phones). Each one says whether they
 * are available and how many people that shift has against how many it needs.
 * A day that already has a shift offers to take it off instead.
 */
export function ShiftPicker({
  anchor,
  name,
  date,
  roleLabel,
  availabilityLabel,
  options,
  shifts,
  pending,
  onPlace,
  onRemove,
  onClose,
}: {
  /** The tapped cell. */
  anchor: HTMLElement;
  name: string;
  date: string;
  roleLabel: string | null;
  availabilityLabel: string | null;
  options: PickerOption[];
  /** What the day already has, by start time. */
  shifts: { shift: UnitShift; label: string }[];
  pending: boolean;
  onPlace: (template: UnitScheduleTemplate) => void;
  onRemove: (shift: UnitShift) => void;
  onClose: () => void;
}) {
  const panelRef = useModalPanel<HTMLDivElement>(onClose);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const assigned = shifts.filter((s) => s.shift.status === "ASSIGNED");

  // The button that had focus goes away with the shift it took off.
  useEffect(() => panelRef.current?.focus(), [panelRef, assigned.length]);

  // Beside the cell from `sm`: below it when there is room, above it otherwise.
  useLayoutEffect(() => {
    function place() {
      const panel = panelRef.current;
      if (!panel) return;
      const cell = anchor.getBoundingClientRect();
      const { offsetWidth: width, offsetHeight: height } = panel;
      const left = Math.min(Math.max(EDGE, cell.left + cell.width / 2 - width / 2), window.innerWidth - width - EDGE);
      const below = cell.bottom + GAP;
      const top = below + height + EDGE <= window.innerHeight ? below : cell.top - GAP - height;
      setPosition({ left, top: Math.max(EDGE, Math.min(top, window.innerHeight - height - EDGE)) });
    }
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [anchor, panelRef, assigned.length]);

  return (
    <div className="fixed inset-0 z-50 !m-0">
      <div className="absolute inset-0 bg-neutral-900/40 sm:bg-transparent" onClick={onClose} aria-hidden />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="shift-picker-title"
        tabIndex={-1}
        style={position ? ({ "--x": `${position.left}px`, "--y": `${position.top}px` } as React.CSSProperties) : undefined}
        className={cn(
          "absolute inset-x-0 bottom-0 max-h-[85dvh] overflow-y-auto rounded-t-2xl border border-neutral-200 bg-white shadow-xl focus:outline-none",
          "sm:inset-x-auto sm:bottom-auto sm:left-[var(--x,0px)] sm:top-[var(--y,0px)] sm:w-80 sm:rounded-xl"
        )}
      >
        <div className="flex items-start justify-between gap-2 px-4 pb-2 pt-3">
          <div className="min-w-0">
            <h2 id="shift-picker-title" className="truncate text-base font-semibold text-neutral-900">
              {name}
            </h2>
            <p className="text-sm text-neutral-600">
              {formatDayKey(date)}
              {availabilityLabel && `, ${availabilityLabel}`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="-mr-2 -mt-1 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-neutral-600 hover:bg-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>

        {shifts.length > 0 && (
          <ul className="space-y-2 px-4 pb-3">
            {shifts.map(({ shift, label }) => (
              <li
                key={shift.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-neutral-200 py-1.5 pl-3 pr-1.5"
              >
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-neutral-900">{label}</span>
                  <span className="block text-2xs tabular-nums text-neutral-600">
                    {hospitalTime(shift.startsAt, false)}-{hospitalTime(shift.endsAt, false)}
                  </span>
                </span>
                {shift.status === "ASSIGNED" && (
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => onRemove(shift)}
                    className="inline-flex h-10 items-center gap-1.5 rounded-md px-3 text-sm font-medium text-accent-700 transition-colors hover:bg-accent-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:opacity-60"
                  >
                    {pending && <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />}
                    Take off
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}

        {assigned.length > 0 ? (
          <p className="border-t border-neutral-100 px-4 py-3 text-sm text-neutral-600">
            To change it, take it off and pick another.
          </p>
        ) : (
          <ul className="border-t border-neutral-100 p-1.5" aria-label="Shifts">
            {options.map(({ template, mark, need }) => (
              <li key={template.id}>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => onPlace(template)}
                  className="flex min-h-[3rem] w-full items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-primary-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500 disabled:opacity-60"
                >
                  <span>
                    <span className="block text-sm font-semibold text-neutral-900">{templateDisplayName(template)}</span>
                    <span className="block text-2xs tabular-nums text-neutral-600">{formatTemplateRange(template)}</span>
                  </span>
                  <span className="text-right text-2xs">
                    {mark !== "NONE" && (
                      <span
                        className={cn(
                          "block font-medium",
                          mark === "AVAILABLE" ? "text-emerald-800" : "text-neutral-600"
                        )}
                      >
                        {mark === "AVAILABLE" ? "Available" : "Not available"}
                      </span>
                    )}
                    {need && needStatus(need) !== "NONE" && (
                      <span
                        className={cn(
                          "block tabular-nums",
                          needStatus(need) === "SHORT" ? "text-accent-700" : "text-neutral-600"
                        )}
                      >
                        {need.scheduled} of {need.needed} {roleLabel}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
