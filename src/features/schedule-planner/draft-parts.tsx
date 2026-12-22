import Link from "next/link";
import { cn } from "@/lib/utils";
import { STAFFING_ROLE_LABEL } from "@/lib/staffing/roles";
import { shortByRole } from "@/lib/schedule-planner/needs";
import type { NeedRow } from "@/lib/staffing/needs";
import type { UnitScheduleTemplate } from "@/lib/unit-schedule/load";
import { monthLabel } from "@/lib/unit-schedule/month";

/** Pieces the draft editor and the read-only draft view share. */

export const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export const CHIP =
  "relative inline-flex min-w-[1.75rem] max-w-full items-center justify-center truncate rounded px-1 text-xs font-bold leading-5";
export const CHIP_TONE = {
  ROTATION: "bg-primary-100 text-primary-900 ring-1 ring-inset ring-primary-300",
  ADDED: "bg-primary-700 text-white",
  LIVE: "bg-neutral-200 text-neutral-700",
  USUAL: "border border-dashed border-neutral-400 bg-white font-medium leading-[1.125rem] text-neutral-600",
} as const;

const CHIP_LABEL: Record<keyof typeof CHIP_TONE, string> = {
  ROTATION: "From their rotation",
  ADDED: "Added by hand",
  LIVE: "Already on the live schedule",
  USUAL: "Usually works, not in this draft",
};

export function ShiftLegend({ tones }: { tones: (keyof typeof CHIP_TONE)[] }) {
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

export function DraftMonths({ months, current, hrefBase }: { months: string[]; current: string; hrefBase: string }) {
  return (
    <nav aria-label="Months in this draft" className="inline-flex rounded-full border border-neutral-200 bg-white p-0.5 shadow-sm">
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
  month,
  today,
  needRows,
}: {
  month: string;
  today: string;
  needRows: NeedRow<UnitScheduleTemplate>[];
}) {
  const short = shortByRole(needRows, today);
  const anyNeeded = needRows.some((r) => Array.from(r.cells.values()).some((c) => c.needed > 0));
  const text = short.length
    ? `${monthLabel(month)} is still short ${short.map((s) => `${s.count} ${STAFFING_ROLE_LABEL[s.role]}`).join(", ")} ${
        short.length === 1 && short[0].count === 1 ? "shift" : "shifts"
      }.`
    : anyNeeded
      ? `${monthLabel(month)} has everyone it needs.`
      : "This unit has no staffing targets yet, so gaps can't be counted.";
  return (
    <p className="text-sm font-medium text-neutral-900" aria-live="polite">
      {text}
    </p>
  );
}
