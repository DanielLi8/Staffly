"use client";

import { cn } from "@/lib/utils";
import { needStatus, type NeedCell } from "@/lib/staffing/needs";
import { formatTemplateRange, templateDisplayName } from "@/lib/staffing/templates";
import type { DayAvailability } from "@/lib/unit-schedule/availability";
import type { UnitScheduleTemplate } from "@/lib/unit-schedule/load";
import { AVAILABILITY_TINT } from "@/features/schedule/schedule-visuals";

/** Pieces the unit schedule entry grid and the schedule planner share. */

export function BrushChip({
  template,
  selected,
  onSelect,
}: {
  template: UnitScheduleTemplate;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cn(
        "inline-flex h-10 items-center gap-2 rounded-full border pl-1.5 pr-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500",
        selected
          ? "border-primary-700 bg-primary-700 text-white"
          : "border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-50"
      )}
    >
      <span
        className={cn(
          "inline-flex h-7 min-w-[1.75rem] items-center justify-center rounded-full px-1.5 text-xs font-bold",
          selected ? "bg-white/20 text-white" : "bg-primary-50 text-primary-800"
        )}
      >
        {template.code}
      </span>
      <span className="font-medium">{templateDisplayName(template)}</span>
      <span className={cn("hidden tabular-nums sm:inline", selected ? "text-white/80" : "text-neutral-600")}>
        {formatTemplateRange(template)}
      </span>
    </button>
  );
}

/**
 * A day's declared availability behind the cell: one strip per shift of the
 * unit's pattern, left to right (Day | Evening | Night), so "days only" reads
 * at a glance and a whole-day declaration fills the cell.
 */
export function AvailabilityTint({ marks }: { marks: DayAvailability["marks"] }) {
  return (
    <span className="absolute inset-0 flex" aria-hidden>
      {marks.map((mark, i) => (
        <span key={i} data-availability={mark} className={cn("flex-1", mark !== "NONE" && AVAILABILITY_TINT[mark])} />
      ))}
    </span>
  );
}

export function GridLegend({ shiftNames }: { shiftNames: string[] }) {
  const swatch = "h-5 w-8 rounded border border-neutral-200";
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-neutral-600" aria-label="Availability legend">
      <li className="flex items-center gap-1.5">
        <span className={cn(swatch, AVAILABILITY_TINT.AVAILABLE)} aria-hidden /> Available
      </li>
      <li className="flex items-center gap-1.5">
        <span className={cn(swatch, AVAILABILITY_TINT.UNAVAILABLE)} aria-hidden /> Not available
      </li>
      <li className="flex items-center gap-1.5">
        <span className={cn(swatch, "bg-white")} aria-hidden /> Nothing entered
      </li>
      <li className="flex items-center gap-1.5">
        <span className={cn(swatch, "border-0 bg-white ring-1 ring-inset ring-amber-400")} aria-hidden /> Two shifts, or
        outside their availability
      </li>
      <li>Each day is split left to right: {shiftNames.join(", ")}.</li>
    </ul>
  );
}

const COUNT_TONE: Record<ReturnType<typeof needStatus>, string> = {
  SHORT: "bg-accent-50 text-accent-700",
  MET: "bg-emerald-50 text-emerald-800",
  OVER: "bg-primary-50 text-primary-800",
  NONE: "text-neutral-500",
};

export function CountCell({
  cell,
  label,
  editable,
  today,
  className,
  onEdit,
}: {
  cell: NeedCell;
  label: string;
  editable: boolean;
  today: boolean;
  className?: string;
  onEdit: () => void;
}) {
  const status = needStatus(cell);
  const text = `${label}: ${cell.scheduled} scheduled of ${cell.needed} needed${cell.open ? `, ${cell.open} open` : ""}${
    cell.overridden ? `, changed from the usual ${cell.usual}` : ""
  }`;
  const body = (
    <span
      className={cn(
        "relative flex h-8 w-full items-center justify-center rounded text-2xs font-semibold tabular-nums",
        COUNT_TONE[status]
      )}
    >
      {status === "NONE" ? "-" : `${cell.scheduled}/${cell.needed}`}
      {cell.overridden && (
        <span className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-primary-600" aria-hidden />
      )}
    </span>
  );
  return (
    <td className={cn("p-0.5", today && "bg-primary-50/70", className)}>
      {editable ? (
        <button
          type="button"
          onClick={onEdit}
          aria-label={`${text}. Change needed`}
          title={text}
          className="block w-full rounded transition-shadow hover:ring-1 hover:ring-primary-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
        >
          {body}
        </button>
      ) : (
        <span title={text} aria-label={text} className="block">
          {body}
        </span>
      )}
    </td>
  );
}

export function CountLegend({ editable = true }: { editable?: boolean }) {
  const swatch =
    "inline-flex h-5 min-w-[2rem] items-center justify-center rounded px-1 text-2xs font-semibold tabular-nums";
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-neutral-600" aria-label="Count legend">
      <li className="flex items-center gap-1.5">
        <span className={cn(swatch, COUNT_TONE.SHORT)}>2/4</span> Short
      </li>
      <li className="flex items-center gap-1.5">
        <span className={cn(swatch, COUNT_TONE.MET)}>4/4</span> Covered
      </li>
      <li className="flex items-center gap-1.5">
        <span className={cn(swatch, COUNT_TONE.OVER)}>5/4</span> Over
      </li>
      <li className="flex items-center gap-1.5">
        <span className="relative inline-flex h-5 w-5 items-center justify-center">
          <span className="h-1.5 w-1.5 rounded-full bg-primary-600" />
        </span>
        Needed number changed for that day
      </li>
      {editable && <li>Tap a count to change how many are needed that day.</li>}
    </ul>
  );
}
