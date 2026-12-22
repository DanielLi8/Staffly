import Link from "next/link";
import { ChevronRight, Megaphone, Thermometer } from "lucide-react";
import { cn, formatShiftRange } from "@/lib/utils";
import { hospitalDateLong, hospitalWeekday } from "@/lib/timezone";
import type { HistoryListEntry } from "@/lib/call-history/load";
import { OutcomePill } from "./outcome-pill";

/** One row per sick call or callout, latest shift first; the whole row opens its history. */
export function HistoryList({ entries }: { entries: HistoryListEntry[] }) {
  return (
    <ul className="divide-y divide-neutral-100">
      {entries.map((entry) => {
        const sick = entry.type === "sick";
        const Icon = sick ? Thermometer : Megaphone;
        return (
          <li key={entry.id}>
            <Link
              href={`/admin/call-history/${entry.id}`}
              className="flex items-start gap-3 px-4 py-3 transition-colors hover:bg-neutral-50/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500 md:items-center"
            >
              <span
                className={cn(
                  "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg",
                  sick ? "bg-amber-50 text-amber-800" : "bg-primary-50 text-primary-700"
                )}
              >
                <Icon className="h-4 w-4" aria-hidden />
              </span>
              <span className="grid min-w-0 flex-1 gap-x-4 gap-y-1.5 md:grid-cols-[minmax(0,1.5fr)_7rem_minmax(0,1fr)] md:items-center">
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-neutral-900">
                    {sick ? `${entry.sickName} called in sick` : `Open shift: ${entry.roleNeeded}`}
                  </span>
                  <span className="block text-xs text-neutral-600 tabular-nums">
                    {hospitalWeekday(entry.startsAt)}, {hospitalDateLong(entry.startsAt)},{" "}
                    <span className="whitespace-nowrap">{formatShiftRange(entry.startsAt, entry.endsAt)}</span>
                  </span>
                  <span className="block text-xs text-neutral-500">
                    {entry.departmentName}
                    {sick && `, ${entry.roleNeeded}`}
                  </span>
                </span>
                <span className="text-xs text-neutral-600 tabular-nums md:text-sm">
                  {entry.contactedCount === null ? "No callout" : `${entry.contactedCount} contacted`}
                </span>
                <span>
                  <OutcomePill outcome={entry.outcome} />
                </span>
              </span>
              <ChevronRight className="mt-2.5 h-4 w-4 shrink-0 text-neutral-400 md:mt-0" aria-hidden />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
