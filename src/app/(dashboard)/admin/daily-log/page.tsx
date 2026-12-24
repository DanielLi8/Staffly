import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft, ChevronRight, ClipboardList } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { DailyLogList } from "@/features/daily-log/log-list";
import { RecordCallButton } from "@/features/phone-calls/record-call-button";
import { getSession } from "@/lib/auth";
import { dailyLogHref, parseDailyLogFilters } from "@/lib/daily-log/filters";
import { loadDailyLog } from "@/lib/daily-log/load";
import { db } from "@/lib/db";
import { addDaysToKey, hospitalCalendarDay, hospitalDate, hospitalInstant } from "@/lib/timezone";

export const metadata = { title: "Daily Log – Staffly" };

const DAY_LINK =
  "inline-flex h-10 items-center gap-1 rounded-md border border-neutral-300 bg-white px-3 text-sm font-medium text-neutral-700 transition-colors hover:bg-neutral-50";

export default async function DailyLogPage({
  searchParams,
}: {
  searchParams: Record<string, string | string[] | undefined>;
}) {
  const session = await getSession();
  if (!session || session.user.role !== "ADMIN") redirect("/");

  const today = hospitalDate(new Date());
  const filters = parseDailyLogFilters(searchParams, today);
  const [log, people, departments] = await Promise.all([
    loadDailyLog(filters),
    db.user.findMany({
      where: { role: { in: ["ADMIN", "MANAGER"] } },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    db.department.findMany({
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true },
    }),
  ]);
  const isToday = filters.day === today;
  const narrowed = Boolean(filters.personId || filters.departmentId);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="page-title">Daily log</h1>
          <p className="mt-0.5 text-sm text-neutral-500">
            Everything done in a day, in order: calls, messages, shifts and schedule changes.
          </p>
        </div>
        <RecordCallButton />
      </div>

      {/* Keyed so the fields follow the URL after a day link or the back button. */}
      <form
        key={dailyLogHref(filters)}
        method="get"
        action="/admin/daily-log"
        className="grid grid-cols-2 items-end gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1.2fr)_auto]"
      >
        <div className="col-span-2 lg:col-span-1">
          <Label htmlFor="log-day">Day</Label>
          <Input id="log-day" name="day" type="date" defaultValue={filters.day} max={today} />
        </div>
        <div>
          <Label htmlFor="log-person">Done by</Label>
          <Select id="log-person" name="person" defaultValue={filters.personId}>
            <option value="">Everyone</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="log-department">Unit</Label>
          <Select id="log-department" name="department" defaultValue={filters.departmentId}>
            <option value="">All units</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="col-span-2 flex items-center gap-3 lg:col-span-1">
          <Button type="submit" variant="outline">
            Show
          </Button>
          {narrowed && (
            <Link
              href={dailyLogHref(filters, { personId: "", departmentId: "" })}
              className="text-sm font-medium text-primary-700 hover:underline"
            >
              Clear
            </Link>
          )}
        </div>
      </form>

      <section aria-labelledby="log-day-title" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="log-day-title" className="section-title">
              {isToday ? "Today, " : ""}
              {hospitalCalendarDay(hospitalInstant(filters.day, 12 * 60))}
            </h2>
            {log.summary && <p className="text-sm text-neutral-600 tabular-nums">{log.summary}</p>}
          </div>
          <nav aria-label="Day" className="flex gap-2">
            <Link href={dailyLogHref(filters, { day: addDaysToKey(filters.day, -1) })} className={DAY_LINK}>
              <ChevronLeft className="h-4 w-4" aria-hidden />
              Day before
            </Link>
            {!isToday && (
              <>
                <Link href={dailyLogHref(filters, { day: addDaysToKey(filters.day, 1) })} className={DAY_LINK}>
                  Day after
                  <ChevronRight className="h-4 w-4" aria-hidden />
                </Link>
                <Link href={dailyLogHref(filters, { day: today })} className={DAY_LINK}>
                  Today
                </Link>
              </>
            )}
          </nav>
        </div>
        <div className="card-base overflow-hidden">
          {log.entries.length === 0 ? (
            <EmptyState
              icon={ClipboardList}
              title="Nothing recorded"
              description={narrowed ? "Try everyone, or all units." : "Calls, callouts and shift changes show up here as they happen."}
            />
          ) : (
            <DailyLogList entries={log.entries} />
          )}
        </div>
      </section>
    </div>
  );
}
