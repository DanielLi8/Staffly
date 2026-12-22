import { AlertTriangle, Ban, TimerReset } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatHours } from "@/lib/schedule-rules/describe";
import type { WorkloadCheck, WorkloadIssue } from "@/lib/schedule-rules/workload";

/**
 * Rest and hours for one person if they take a shift: the pay-period hours
 * line and any warnings or blocks (`WorkloadCheck`). Shared by the award list,
 * the swap/giveaway approval queue and the nurse's bid page, so they read the
 * same everywhere.
 */

/** "Pay period Dec 13-26: 64 of 75 h (56 + 8)", plus an overtime pill. */
export function PayPeriodHours({
  check,
  className,
  prefix = "Pay period",
}: {
  check: WorkloadCheck;
  className?: string;
  /** Leads the line, e.g. "Giveaway to Priya". */
  prefix?: string;
}) {
  const { payPeriod, payType, overtimeHours } = check.payType;
  const added = payPeriod.hoursAfter - payPeriod.hoursBefore;
  const overtime = payType === "OVERTIME";
  return (
    <p className={cn("text-xs text-neutral-500 tabular-nums", className)}>
      {prefix} <span className="whitespace-nowrap">{payPeriod.label}:</span>{" "}
      <span className={overtime ? "font-semibold text-amber-800" : "text-neutral-700"}>
        {formatHours(payPeriod.hoursAfter)}
      </span>{" "}
      of {formatHours(payPeriod.overtimeLine)} h{" "}
      <span className="whitespace-nowrap">
        ({formatHours(payPeriod.hoursBefore)} + {formatHours(added)})
      </span>
      {overtime && (
        <span className="ml-1.5 inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 align-middle text-2xs font-medium text-amber-800">
          <TimerReset className="h-3 w-3" aria-hidden="true" />
          Overtime{overtimeHours > 0 ? ` +${formatHours(overtimeHours)} h` : ""}
        </span>
      )}
    </p>
  );
}

/** Amber warnings and red blocks; renders nothing when there are none. */
export function WorkloadIssues({
  blocks,
  warnings,
  className,
}: {
  blocks: WorkloadIssue[];
  warnings: WorkloadIssue[];
  className?: string;
}) {
  if (blocks.length === 0 && warnings.length === 0) return null;
  return (
    <ul className={cn("space-y-1", className)}>
      {blocks.map((issue) => (
        <li key={issue.key} className="flex items-start gap-1.5 text-xs text-accent-700">
          <Ban className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            <span className="sr-only">Blocked: </span>
            {issue.message}
          </span>
        </li>
      ))}
      {warnings.map((issue) => (
        <li key={issue.key} className="flex items-start gap-1.5 text-xs text-amber-800">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            <span className="sr-only">Warning: </span>
            {issue.message}
          </span>
        </li>
      ))}
    </ul>
  );
}
