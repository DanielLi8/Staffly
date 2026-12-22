import Link from "next/link";
import { cn } from "@/lib/utils";
import { STAFFING_ROLE_LABEL } from "@/lib/staffing/roles";
import { shortByRole } from "@/lib/schedule-planner/needs";
import type { NeedRow } from "@/lib/staffing/needs";
import type { UnitScheduleTemplate } from "@/lib/unit-schedule/load";
import { formatClockMinute } from "@/lib/staffing/templates";
import { inPlan, type PlanSpan } from "@/lib/schedule-planner/span";
import { shiftCode, type UnitShift } from "@/lib/unit-schedule/grid";
import { monthLabel } from "@/lib/unit-schedule/month";
import { PeriodNav } from "@/features/unit-schedule/period-nav";

/** Pieces the draft editor and the read-only draft view share. */

export const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

const CHIP =
  "relative inline-flex min-w-[1.75rem] max-w-full items-center justify-center truncate rounded px-1 text-xs font-bold leading-5";
const CHIP_TONE = {
  ROTATION: "bg-primary-100 text-primary-900 ring-1 ring-inset ring-primary-300",
  ADDED: "bg-primary-700 text-white",
  LIVE: "bg-neutral-200 text-neutral-700",
  USUAL: "border border-dashed border-neutral-400 bg-white font-medium leading-[1.125rem] text-neutral-600",
} as const;

export type ChipTone = keyof typeof CHIP_TONE;

/** A shift as a cell shows it: its code in the month overview, its name and hours in the wide view. */
export interface ShiftText {
  code: string;
  name: string;
  hours: string | null;
}

const clock = (minute: number) => formatClockMinute(minute).replace(/:00$/, "");

export function templateText(t: UnitScheduleTemplate | undefined): ShiftText {
  return t
    ? { code: t.code, name: t.label, hours: `${clock(t.startMinute)}-${clock(t.endMinute)}` }
    : { code: "?", name: "?", hours: null };
}

export function liveShiftText(shift: UnitShift, templates: UnitScheduleTemplate[]): ShiftText {
  const { code } = shiftCode(shift, templates);
  const template = templates.find((t) => t.code === code);
  return template ? templateText(template) : { code, name: code, hours: null };
}

export function ShiftChip({ text, tone, wide, className }: { text: ShiftText; tone: ChipTone; wide: boolean; className?: string }) {
  if (!wide) return <span className={cn(CHIP, CHIP_TONE[tone], className)}>{text.code}</span>;
  return (
    <span className={cn(CHIP, "w-full flex-col whitespace-nowrap py-0.5 leading-tight", CHIP_TONE[tone], className)}>
      {text.name}
      {text.hours && <span className="text-2xs font-medium leading-tight tabular-nums">{text.hours}</span>}
    </span>
  );
}

const CHIP_LABEL: Record<ChipTone, string> = {
  ROTATION: "From their rotation",
  ADDED: "Added by hand",
  LIVE: "Already on the live schedule",
  USUAL: "Usually works, not in this draft",
};

export function ShiftLegend({ tones }: { tones: ChipTone[] }) {
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-neutral-600" aria-label="Shift legend">
      {tones.map((tone) => (
        <li key={tone} className="flex items-center gap-1.5">
          <span className={cn(CHIP, CHIP_TONE[tone])} aria-hidden>
            D
          </span>
          {CHIP_LABEL[tone]}
        </li>
      ))}
    </ul>
  );
}

const PILL = "inline-flex rounded-full border border-neutral-200 bg-white p-0.5 shadow-sm";

/** Page through a draft two weeks at a time, or switch to the month overview. */
export function DraftNav({ months, span, hrefBase }: { months: string[]; span: PlanSpan; hrefBase: string }) {
  const period = (start: string | null) => start && `${hrefBase}period=${start}`;
  const layouts = [
    { label: "Two weeks", href: `${hrefBase}period=${span.periodLink}`, on: !span.month },
    { label: "Month", href: `${hrefBase}month=${span.monthLink}`, on: !!span.month },
  ];
  return (
    <>
      {span.month ? (
        <DraftMonths months={months} current={span.month} hrefBase={hrefBase} />
      ) : (
        <PeriodNav label={span.label} prevHref={period(span.prev)} nextHref={period(span.next)} />
      )}
      <nav aria-label="Days on screen" className={PILL}>
        {layouts.map((l) => (
          <Link
            key={l.label}
            href={l.href}
            scroll={false}
            aria-current={l.on ? "page" : undefined}
            className={cn(
              "inline-flex h-10 items-center rounded-full px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500",
              l.on ? "bg-primary-700 text-white" : "text-neutral-700 hover:bg-neutral-100"
            )}
          >
            {l.label}
          </Link>
        ))}
      </nav>
    </>
  );
}

function DraftMonths({ months, current, hrefBase }: { months: string[]; current: string; hrefBase: string }) {
  return (
    <nav aria-label="Months in this draft" className={PILL}>
      {months.map((m) => (
        <Link
          key={m}
          href={`${hrefBase}month=${m}`}
          scroll={false}
          aria-current={m === current ? "page" : undefined}
          className={cn(
            "inline-flex h-10 items-center rounded-full px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500",
            m === current ? "bg-primary-700 text-white" : "text-neutral-700 hover:bg-neutral-100"
          )}
        >
          {monthLabel(m)}
        </Link>
      ))}
    </nav>
  );
}

export function ShortSummary({
  plan,
  today,
  needRows,
}: {
  plan: { firstMonth: string; lastMonth: string; span: PlanSpan };
  today: string;
  needRows: NeedRow<UnitScheduleTemplate>[];
}) {
  const { label } = plan.span;
  const counts = (day: string) => day >= today && inPlan(plan, day);
  const short = shortByRole(needRows, counts);
  const anyNeeded = needRows.some((r) => Array.from(r.cells).some(([day, c]) => counts(day) && c.needed > 0));
  const text = short.length
    ? `${label} is still short ${short.map((s) => `${s.count} ${STAFFING_ROLE_LABEL[s.role]}`).join(", ")} ${
        short.length === 1 && short[0].count === 1 ? "shift" : "shifts"
      }.`
    : anyNeeded
      ? `${label} has everyone it needs.`
      : "These days have no staffing targets, so gaps can't be counted.";
  return (
    <p className="text-sm font-medium text-neutral-900" aria-live="polite">
      {text}
    </p>
  );
}
