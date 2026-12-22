"use client";

import { useEffect, useRef, useState } from "react";
import { format } from "date-fns";
import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { dayKeyToLocalDate } from "@/lib/timezone";
import { addMonths, monthDayKeys, monthLabel } from "@/lib/unit-schedule/month";
import { DAY_PLURAL_LABEL, DAY_SHORT_LABEL, DISPLAY_DAYS } from "@/lib/staffing/targets";
import { allPicked, daysForPick, leadingBlanks, openDays, withDays, type MonthPick } from "@/lib/staffing/date-picks";

export interface CalendarDay {
  /** Everyone needed that day, all shifts and roles. */
  total: number;
  usualTotal: number;
  /** The date has at least one number of its own. */
  changed: boolean;
}

const QUICK_PICKS: { pick: MonthPick; label: string }[] = [
  { pick: "weekdays", label: "Weekdays" },
  { pick: "weekends", label: "Weekends" },
  { pick: "month", label: "Whole month" },
];

const arrowClass =
  "inline-flex h-10 w-10 items-center justify-center rounded-full text-neutral-600 transition-colors hover:bg-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:pointer-events-none disabled:opacity-40";

function difference(day: CalendarDay): string {
  const n = day.total - day.usualTotal;
  return n === 0 ? "Changed" : n > 0 ? `+${n}` : `−${-n}`;
}

/**
 * A month where each tap turns a date on or off, across as many months as
 * needed. A mouse drag paints a run of days, Shift+click fills up to the last
 * date tapped, and a weekday heading takes every one of that day in the month.
 */
export function DateCalendar({
  month,
  today,
  selected,
  dayInfo,
  onMonth,
  onSelect,
}: {
  month: string;
  today: string;
  selected: ReadonlySet<string>;
  dayInfo: (dayKey: string) => CalendarDay;
  onMonth: (month: string) => void;
  onSelect: (selected: Set<string>) => void;
}) {
  const days = monthDayKeys(month);
  const lastTapped = useRef<string | null>(null);

  // The drag lives in a ref so a fast mousedown-mouseup never reads a stale
  // value; `painted` only draws the run while the button is down.
  const drag = useRef<{ from: string; to: string } | null>(null);
  const [painted, setPainted] = useState<{ days: string[]; on: boolean } | null>(null);
  const run = (a: string, b: string) => openDays(month, today).filter((k) => k >= (a < b ? a : b) && k <= (a < b ? b : a));

  const finishDrag = useRef(() => {});
  finishDrag.current = () => {
    const d = drag.current;
    drag.current = null;
    setPainted(null);
    if (d && d.from !== d.to) {
      onSelect(withDays(selected, run(d.from, d.to), !selected.has(d.from)));
      lastTapped.current = d.to;
    }
  };
  useEffect(() => {
    const end = () => finishDrag.current();
    window.addEventListener("mouseup", end);
    return () => window.removeEventListener("mouseup", end);
  }, []);

  function tap(key: string, extend: boolean) {
    if (extend && lastTapped.current) onSelect(withDays(selected, run(lastTapped.current, key), true));
    else onSelect(withDays(selected, [key], !selected.has(key)));
    lastTapped.current = key;
  }

  function togglePick(pick: MonthPick) {
    const picked = daysForPick(month, today, pick);
    onSelect(withDays(selected, picked, !allPicked(selected, picked)));
  }

  return (
    <div className="select-none">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="-ml-2 flex items-center">
          <button
            type="button"
            className={arrowClass}
            aria-label="Previous month"
            disabled={month <= today.slice(0, 7)}
            onClick={() => onMonth(addMonths(month, -1))}
          >
            <ChevronLeft className="h-4 w-4" aria-hidden />
          </button>
          <h3 className="min-w-[9.5rem] text-center text-base font-semibold text-neutral-900" aria-live="polite">
            {monthLabel(month)}
          </h3>
          <button type="button" className={arrowClass} aria-label="Next month" onClick={() => onMonth(addMonths(month, 1))}>
            <ChevronRight className="h-4 w-4" aria-hidden />
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={`Pick dates in ${monthLabel(month)}`}>
          {QUICK_PICKS.map(({ pick, label }) => {
            const picked = daysForPick(month, today, pick);
            const on = allPicked(selected, picked);
            return (
              <button
                key={pick}
                type="button"
                aria-pressed={on}
                disabled={picked.length === 0}
                onClick={() => togglePick(pick)}
                className={cn(
                  "h-9 rounded-full border px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:pointer-events-none disabled:opacity-40",
                  on
                    ? "border-primary-700 bg-primary-700 text-white"
                    : "border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-50"
                )}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-3 grid grid-cols-7 gap-1">
        {DISPLAY_DAYS.map((d) => {
          const picked = daysForPick(month, today, d);
          return (
            <button
              key={d}
              type="button"
              aria-label={`All ${DAY_PLURAL_LABEL[d]} in ${monthLabel(month)}`}
              aria-pressed={allPicked(selected, picked)}
              disabled={picked.length === 0}
              onClick={() => togglePick(d)}
              className="h-9 rounded-md text-xs font-semibold text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:pointer-events-none disabled:text-neutral-500"
            >
              {DAY_SHORT_LABEL[d]}
            </button>
          );
        })}
        {Array.from({ length: leadingBlanks(month) }, (_, i) => (
          <span key={`blank-${i}`} aria-hidden />
        ))}
        {days.map((key) => {
          const past = key < today;
          const info = dayInfo(key);
          const on = painted?.days.includes(key) ? painted.on : selected.has(key);
          return (
            <button
              key={key}
              type="button"
              disabled={past}
              aria-pressed={past ? undefined : on}
              aria-label={`${format(dayKeyToLocalDate(key), "EEEE, MMMM d")}${key === today ? ", today" : ""}${
                past ? ", past" : `, ${info.total} needed${info.changed ? `, usually ${info.usualTotal}` : ""}`
              }`}
              onClick={(e) => tap(key, e.shiftKey)}
              onMouseDown={(e) => {
                if (e.button === 0 && !e.shiftKey) drag.current = { from: key, to: key };
              }}
              onMouseEnter={() => {
                if (!drag.current) return;
                drag.current.to = key;
                setPainted({ days: run(drag.current.from, key), on: !selected.has(drag.current.from) });
              }}
              className={cn(
                "flex h-[4.5rem] min-w-0 flex-col rounded-lg border p-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1 sm:p-2",
                past && "cursor-default border-transparent bg-neutral-50",
                !past && !on && "border-neutral-200 bg-white hover:border-primary-200 hover:bg-primary-50",
                on && "border-primary-700 bg-primary-100 ring-1 ring-inset ring-primary-700"
              )}
            >
              <span className="flex w-full items-center justify-between">
                <span
                  className={cn(
                    "text-xs tabular-nums",
                    past ? "text-neutral-500" : "font-medium text-neutral-700",
                    key === today && "font-bold text-primary-700 underline decoration-2 underline-offset-4"
                  )}
                >
                  {Number(key.slice(8))}
                </span>
                {on && (
                  <span className="hidden h-4 w-4 items-center justify-center rounded-full bg-primary-700 text-white sm:flex">
                    <Check className="h-2.5 w-2.5" aria-hidden />
                  </span>
                )}
              </span>
              {!past && (
                <span className="mt-auto flex w-full flex-wrap items-baseline justify-between gap-x-1">
                  <span className="text-base font-semibold leading-tight tabular-nums text-neutral-900">{info.total}</span>
                  {info.changed && (
                    <span
                      className={cn(
                        "text-2xs font-semibold leading-tight tabular-nums text-primary-700",
                        info.total === info.usualTotal && "sr-only sm:not-sr-only"
                      )}
                    >
                      {difference(info)}
                    </span>
                  )}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
