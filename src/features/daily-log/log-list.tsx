import Link from "next/link";
import {
  ArrowLeftRight,
  CalendarClock,
  CalendarDays,
  Megaphone,
  MessageSquareReply,
  Phone,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { LogEntry, LogKind } from "@/lib/daily-log/entries";
import { hospitalTime } from "@/lib/timezone";
import { cn } from "@/lib/utils";

const ICON: Record<LogKind, LucideIcon> = {
  call: Phone,
  contact: Megaphone,
  answer: MessageSquareReply,
  shift: CalendarClock,
  schedule: CalendarDays,
  swap: ArrowLeftRight,
  staff: Users,
};

/** Longer lists of names start folded, so one big callout doesn't bury the day. */
const NAMES_SHOWN = 6;

/** One day, oldest first, the way it happened. */
export function DailyLogList({ entries }: { entries: LogEntry[] }) {
  return (
    <ol className="divide-y divide-neutral-100">
      {entries.map((entry) => {
        const Icon = ICON[entry.kind];
        return (
          <li key={entry.id} className="flex gap-3 px-4 py-3 sm:gap-4">
            <time
              dateTime={entry.at.toISOString()}
              className="w-16 shrink-0 pt-1.5 text-right text-xs text-neutral-600 tabular-nums"
            >
              {hospitalTime(entry.at)}
            </time>
            <span
              className={cn(
                "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg",
                entry.kind === "call" ? "bg-primary-100 text-primary-800" : "bg-neutral-100 text-neutral-600"
              )}
            >
              <Icon className="h-4 w-4" aria-hidden />
            </span>
            <div className="min-w-0 flex-1 space-y-0.5 text-sm">
              <p className="text-neutral-900">
                <span className="font-semibold">{entry.title}</span>
                <span className="text-neutral-600"> · {entry.actorName ?? "Automatic"}</span>
              </p>
              {entry.details && <p className="break-words text-neutral-700">{entry.details}</p>}
              <Contacted names={entry.contacted} />
              {entry.steps.length > 0 && (
                <details>
                  <summary className="cursor-pointer font-medium text-primary-700">Show each one</summary>
                  <ul className="mt-1 space-y-1 text-neutral-700">
                    {entry.steps.map((step) => (
                      <li key={step.id}>
                        <span className="text-neutral-600 tabular-nums">{hospitalTime(step.at)}</span> {step.text}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {entry.shift && (
                <Link
                  href={`/admin/shifts/${entry.shift.id}`}
                  className="inline-block text-xs font-medium text-primary-700 hover:underline"
                >
                  {entry.shift.label}
                </Link>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function Contacted({ names }: { names: string[] }) {
  if (names.length === 0) return null;
  const list = names.join(", ");
  if (names.length <= NAMES_SHOWN) return <p className="text-neutral-700">Messaged {list}.</p>;
  return (
    <details>
      <summary className="cursor-pointer font-medium text-primary-700">Messaged {names.length} people</summary>
      <p className="mt-1 text-neutral-700">{list}</p>
    </details>
  );
}
