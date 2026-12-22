import Link from "next/link";
import { db } from "@/lib/db";
import { getSession, actorFromSession } from "@/lib/auth";
import { workerAvailableShiftWhere } from "@/lib/authz";
import { positionMatchesRole } from "@/lib/shifts/role-match";
import { redirect } from "next/navigation";
import { shiftCardInclude } from "@/lib/shift-include";
import { addDays, format, isSameDay, startOfDay } from "date-fns";
import { Avatar } from "@/components/ui/avatar";
import { getDepartmentIcon } from "@/lib/department-icons";
import { formatCalendarDay, formatShiftRange } from "@/lib/utils";
import { addDaysToKey, hospitalInstant, hospitalMonthDay, hospitalTime, hospitalWeekday } from "@/lib/timezone";
import { startsIn } from "@/lib/callout/queue";
import { formatHours } from "@/lib/schedule-rules/describe";
import { payPeriodHours } from "@/lib/schedule-rules/hours";
import { calendarDateKey, payPeriodFor, payPeriodLabel } from "@/lib/schedule-rules/pay-period";
import { PAY_PERIOD_OVERTIME_HOURS } from "@/lib/schedule-rules/policy";
import { ShiftBlock } from "@/features/schedule/shift-block";
import { IncomingRequestsPanel } from "@/features/shift-swap/incoming-requests-panel";
import { listIncomingShiftSwapRequests } from "@/app/actions/shift-swap";
import { isRosterRole } from "@/lib/roles/access-role";

export const metadata = { title: "Staffly Portal – Dashboard" };

const AGENDA_DAYS = 5;

export default async function WorkerDashboardPage() {
  const session = await getSession();
  if (!session) redirect("/login");

  const actor = actorFromSession(session);
  const workerId = session.user.id;
  const now = new Date();
  // The current 14-day pay period, as hospital-clock instants.
  const period = payPeriodFor(now);
  const periodStart = hospitalInstant(calendarDateKey(period.start), 0);
  const periodEnd = hospitalInstant(addDaysToKey(calendarDateKey(period.end), 1), 0);
  const agendaStart = startOfDay(now);
  const agendaEnd = addDays(agendaStart, AGENDA_DAYS);

  const [matchableShifts, periodShifts, upcomingAssigned, nextShift, worker] = await Promise.all([
    db.shift.findMany({
      where: workerAvailableShiftWhere(actor),
      orderBy: { startsAt: "asc" },
      include: shiftCardInclude,
    }),
    db.shift.findMany({
      where: {
        assignedWorkerId: workerId,
        status: { in: ["ASSIGNED", "CLOSED"] },
        startsAt: { gte: periodStart, lt: periodEnd },
      },
      select: { startsAt: true, endsAt: true },
    }),
    db.shift.findMany({
      where: {
        assignedWorkerId: workerId,
        status: "ASSIGNED",
        startsAt: { gte: agendaStart, lt: agendaEnd },
      },
      orderBy: { startsAt: "asc" },
      include: { department: { select: { name: true, code: true } } },
    }),
    // The shift in progress, or else the next one to start.
    db.shift.findFirst({
      where: { assignedWorkerId: workerId, status: "ASSIGNED", endsAt: { gt: now } },
      orderBy: { startsAt: "asc" },
      include: { department: { select: { name: true, code: true } } },
    }),
    db.user.findUnique({ where: { id: workerId }, select: { position: true } }),
  ]);

  // A colleague's swap/giveaway waiting on this worker belongs on their home
  // page, not only on /worker/schedule (QA). Only for people who work shifts: an ADMIN
  // previewing the worker portal has no incoming requests.
  const incomingRequests = isRosterRole(session.user.role) ? await listIncomingShiftSwapRequests() : [];

  const openShifts = matchableShifts
    .filter((s) => positionMatchesRole(worker?.position, s.roleNeeded))
    .slice(0, 6);

  // Same counting as the rule checker: real durations, by the day a shift starts.
  const hoursScheduled = payPeriodHours(periodShifts, now);

  const agendaDays = Array.from({ length: AGENDA_DAYS }, (_, i) => addDays(agendaStart, i));

  const first = session.user.name?.split(" ")[0] ?? "there";
  const nextInProgress = nextShift ? nextShift.startsAt <= now : false;

  return (
    <div className="space-y-8">
      <div className="flex items-center gap-3">
        <Avatar name={session.user.name} size="lg" />
        <h1 className="page-title text-3xl md:text-4xl">Welcome back, {first}</h1>
      </div>

      <IncomingRequestsPanel requests={incomingRequests} />

      <section aria-labelledby="next-shift-heading" className="space-y-3">
        <h2 id="next-shift-heading" className="section-title">
          {nextInProgress ? "On shift now" : "Next shift"}
        </h2>
        {nextShift ? (
          <Link
            href="/worker/schedule"
            className="card-base flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 p-5 hover:shadow-md transition-shadow"
          >
            <div className="min-w-0">
              <p className="text-xl font-semibold text-primary-900 tabular-nums">
                {formatCalendarDay(nextShift.startsAt)}
              </p>
              <p className="text-base text-neutral-800 tabular-nums">
                {formatShiftRange(nextShift.startsAt, nextShift.endsAt)}
              </p>
              <p className="text-sm text-neutral-500 mt-1">
                {nextShift.department.name}
                {nextShift.unit ? `, Unit ${nextShift.unit}` : ""}
              </p>
            </div>
            <span className="self-start sm:self-center rounded-full bg-primary-50 border border-primary-200 px-3 py-1 text-sm font-medium text-primary-800 tabular-nums">
              {nextInProgress ? `Ends ${hospitalTime(nextShift.endsAt)}` : startsIn(nextShift.startsAt, now)}
            </span>
          </Link>
        ) : (
          <div className="card-base p-5 text-sm text-neutral-500">
            No upcoming shifts. Pick one up from the open shifts below.
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-8 md:gap-6">
        <section aria-labelledby="open-shifts-heading" className="space-y-3 min-w-0">
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="open-shifts-heading" className="section-title">
              Open shifts for you ({openShifts.length})
            </h2>
            <Link href="/worker/shifts" className="text-sm font-medium text-primary-700 hover:underline shrink-0">
              All open shifts
            </Link>
          </div>
          {openShifts.length === 0 ? (
            <div className="card-base p-5 text-sm text-neutral-500">
              No open shifts match your role right now. New callouts appear here and by text.
            </div>
          ) : (
            <ul className="card-base divide-y divide-neutral-100 overflow-hidden">
              {openShifts.map((shift) => {
                const Icon = getDepartmentIcon(shift.department.iconKey);
                const hasBid = shift.bids.some((b) => b.workerId === workerId && b.status === "PENDING");
                return (
                  <li key={shift.id}>
                    <Link
                      href={`/worker/shifts/${shift.id}`}
                      className="flex items-center gap-3 px-4 py-3 hover:bg-neutral-50/60 transition-colors"
                    >
                      <div className="w-9 h-9 rounded-lg bg-primary-50 flex items-center justify-center shrink-0">
                        <Icon className="w-4 h-4 text-primary-700" aria-hidden />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-neutral-900">{shift.department.name}</p>
                        <p className="text-xs text-neutral-500">{shift.roleNeeded}</p>
                        <p className="text-xs text-neutral-500 tabular-nums">
                          {hospitalWeekday(shift.startsAt)}, {hospitalMonthDay(shift.startsAt)},{" "}
                          <span className="whitespace-nowrap">{formatShiftRange(shift.startsAt, shift.endsAt)}</span>
                        </p>
                      </div>
                      {hasBid ? (
                        <span className="shrink-0 rounded-full bg-neutral-100 border border-neutral-200 px-2.5 py-0.5 text-xs font-medium text-neutral-700">
                          Bid placed
                        </span>
                      ) : (
                        <span className="shrink-0 inline-flex items-center h-9 px-4 rounded-md bg-primary-700 text-sm font-semibold text-white">
                          Bid
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section aria-labelledby="week-heading" className="space-y-3 min-w-0">
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="week-heading" className="section-title">
              Coming up
            </h2>
            <p className="text-sm text-neutral-500 tabular-nums text-right">
              Pay period {payPeriodLabel(period)}:{" "}
              <span className="whitespace-nowrap">
                <span className="font-semibold text-neutral-900">{formatHours(hoursScheduled)}h</span> of{" "}
                {PAY_PERIOD_OVERTIME_HOURS}h
              </span>
            </p>
          </div>
          <Link href="/worker/schedule" className="card-base block px-4 py-1 hover:shadow-md transition-shadow">
            {agendaDays.map((day) => {
              const dayShifts = upcomingAssigned.filter((s) => isSameDay(s.startsAt, day));
              return (
                <div key={day.toISOString()} className="flex items-start gap-3 py-2.5 border-b border-neutral-100 last:border-0">
                  <div className="w-14 shrink-0 whitespace-nowrap">
                    <p className="text-xs font-medium text-neutral-500">{format(day, "EEE")}</p>
                    <p className="text-sm font-semibold text-neutral-800">{format(day, "MMM d")}</p>
                  </div>
                  <div className="flex-1 min-w-0 space-y-1">
                    {dayShifts.length === 0 ? (
                      <p className="text-sm text-neutral-500 pt-2">Nothing scheduled</p>
                    ) : (
                      dayShifts.map((shift) => <ShiftBlock key={shift.id} shift={shift} compact />)
                    )}
                  </div>
                </div>
              );
            })}
          </Link>
        </section>
      </div>
    </div>
  );
}
