import Link from "next/link";
import { ArrowLeftRight, ChevronRight, Plus, Thermometer } from "lucide-react";
import { actorFromSession, getSession } from "@/lib/auth";
import { canManageShifts, managedSwapWhere, shiftListWhere } from "@/lib/authz";
import { db } from "@/lib/db";
import { redirect } from "next/navigation";
import { Avatar } from "@/components/ui/avatar";
import { formatCalendarDay, formatDateTime, formatRelative, formatShiftRange } from "@/lib/utils";
import { getDepartmentIcon } from "@/lib/department-icons";
import { shiftCardInclude } from "@/lib/shift-include";
import { hospitalMonthDay, hospitalTime, hospitalWeekday } from "@/lib/timezone";
import { cascadeSummary, startsIn, type CascadeState } from "@/lib/callout/queue";
import { cn } from "@/lib/utils";
import type { ShiftWithRelations } from "@/types";
import { SWAP_REASSIGNED_ACTION } from "@/lib/shift-swap/audit";

const OPEN_QUEUE_LIMIT = 20;
const RECENTLY_ASSIGNED_LIMIT = 6;

/** The activity rows that record a worker being put on a shift. */
const ASSIGNMENT_ACTIONS = ["WORKER_ASSIGNED", ...Object.values(SWAP_REASSIGNED_ACTION)];

// Outreach state only; a stopped or exhausted callout keeps taking bids, so none
// of these is an alarm (DESIGN.md "The One Alarm Rule").
const CASCADE_STYLE: Record<CascadeState, string> = {
  none: "bg-neutral-100 text-neutral-700 border-neutral-200",
  scheduled: "bg-primary-50 text-primary-800 border-primary-200",
  running: "bg-primary-50 text-primary-800 border-primary-200",
  held: "bg-amber-50 text-amber-800 border-amber-200",
  stopped: "bg-neutral-100 text-neutral-700 border-neutral-200",
  exhausted: "bg-neutral-100 text-neutral-700 border-neutral-200",
  filled: "bg-emerald-50 text-emerald-800 border-emerald-200",
};

export const metadata = { title: "Staffing Overview – Staffly" };

export default async function AdminDashboardPage() {
  const session = await getSession();
  if (!session || !canManageShifts(session.user.role)) redirect("/");
  const actor = actorFromSession(session);

  const [pendingSickCalls, pendingSwapCount, openShifts, recentAssignments] = await Promise.all([
    // A sick call stays here until the admin posts cover or leaves it
    // uncovered, or the shift is over and the question is moot.
    // Covering a sick call is a scheduler's call, so a manager isn't asked.
    actor.role !== "ADMIN" ? [] : db.sickCall.findMany({
      where: { status: "PENDING", shift: { endsAt: { gt: new Date() } } },
      orderBy: { shift: { startsAt: "asc" } },
      include: {
        worker: { select: { name: true } },
        shift: { select: { id: true, startsAt: true, endsAt: true, roleNeeded: true, department: { select: { name: true } } } },
      },
    }),
    db.shiftSwapRequest.count({ where: { AND: [managedSwapWhere(actor), { status: "PENDING_APPROVAL" }] } }),
    db.shift.findMany({
      where: shiftListWhere(actor, { status: "OPEN" }),
      orderBy: { startsAt: "asc" },
      take: OPEN_QUEUE_LIMIT,
      include: {
        department: { select: { name: true, iconKey: true } },
        campaign: true,
        _count: { select: { bids: { where: { status: "PENDING" } } } },
      },
    }),
    // "Recently assigned" means the assignment is recent, not the shift's last
    // edit: ordered by the activity that put the current worker on it (an
    // award or an approved swap/giveaway). `updatedAt` surfaced September
    // roster rows that merely happened to be written last (QA).
    db.shiftActivity.findMany({
      where: { action: { in: ASSIGNMENT_ACTIONS }, shift: shiftListWhere(actor, { status: "ASSIGNED" }) },
      orderBy: { createdAt: "desc" },
      distinct: ["shiftId"],
      take: RECENTLY_ASSIGNED_LIMIT,
      select: { createdAt: true, shift: { include: shiftCardInclude } },
    }),
  ]);

  const now = new Date();

  return (
    <div className="space-y-10">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <h1 className="page-title text-3xl md:text-4xl">Staffing Overview</h1>
        <Link
          href="/admin/shifts/new"
          className="inline-flex items-center justify-center gap-2 h-11 px-5 text-sm font-semibold rounded-xl bg-primary-700 text-white hover:bg-primary-800 shadow-sm transition-colors shrink-0"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          Create New Shift
        </Link>
      </div>

      {pendingSickCalls.length > 0 && (
        <section aria-labelledby="sick-calls-heading">
          <div className="flex items-center justify-between mb-4">
            <h2 id="sick-calls-heading" className="section-title">
              Sick calls to decide ({pendingSickCalls.length})
            </h2>
            <Link href="/admin/call-history?type=sick" className="text-sm font-medium text-primary-700 hover:underline">
              Sick call history
            </Link>
          </div>
          <div className="card-base overflow-hidden border-amber-200">
            <ul className="divide-y divide-amber-100">
              {pendingSickCalls.map((sickCall) => (
                <li key={sickCall.id}>
                  <Link
                    href={`/admin/shifts/${sickCall.shift.id}`}
                    className="flex items-center gap-3 px-4 py-3 bg-amber-50/60 hover:bg-amber-50 transition-colors"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-amber-200 bg-white text-amber-800">
                      <Thermometer className="h-4 w-4" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-neutral-900">
                        {sickCall.worker.name} called in sick
                      </span>
                      <span className="block text-xs text-neutral-600 tabular-nums">
                        {sickCall.shift.department.name}, {sickCall.shift.roleNeeded}, {formatCalendarDay(sickCall.shift.startsAt)},{" "}
                        <span className="whitespace-nowrap">
                          {formatShiftRange(sickCall.shift.startsAt, sickCall.shift.endsAt)}
                        </span>
                      </span>
                    </span>
                    <span className="hidden sm:inline text-sm font-medium text-primary-700 whitespace-nowrap">Decide cover</span>
                    <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {pendingSwapCount > 0 && (
        <Link
          href="/admin/shift-swaps"
          className="card-base flex items-center gap-3 px-4 py-3 hover:bg-neutral-50/60 transition-colors"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-50 text-primary-700">
            <ArrowLeftRight className="h-4 w-4" aria-hidden />
          </span>
          <span className="min-w-0 flex-1 text-sm font-semibold text-neutral-900">
            {pendingSwapCount} shift swap or giveaway {pendingSwapCount === 1 ? "request" : "requests"} to decide
          </span>
          <span className="hidden sm:inline text-sm font-medium text-primary-700 whitespace-nowrap">Review</span>
          <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" aria-hidden />
        </Link>
      )}

      <section>
        <div className="flex items-center justify-between mb-4">
          <h2 className="section-title">Open shifts, soonest first</h2>
          <Link href="/admin/shifts" className="text-sm font-medium text-primary-700 hover:underline">
            All shifts
          </Link>
        </div>
        {openShifts.length === 0 ? (
          <div className="card-base p-12 text-center text-neutral-500 text-sm">
            No open shifts. Create one to notify staff.
          </div>
        ) : (
          <div className="card-base overflow-hidden">
            <div className="hidden md:grid grid-cols-[minmax(0,1.7fr)_minmax(0,0.8fr)_minmax(0,1.3fr)_5rem_1rem] gap-4 px-4 py-2.5 border-b border-neutral-200 bg-neutral-50/80 text-xs font-medium text-neutral-500">
              <span>Shift</span>
              <span>Starts</span>
              <span>Callout</span>
              <span className="text-right">Bids</span>
              <span />
            </div>
            <ul className="divide-y divide-neutral-100">
              {openShifts.map((shift) => (
                <OpenShiftRow key={shift.id} shift={shift} now={now} />
              ))}
            </ul>
          </div>
        )}
      </section>

      <section>
        <div className="flex items-center justify-between mb-4">
          <h2 className="section-title">Recently assigned</h2>
          <Link href="/admin/shifts?status=ASSIGNED" className="text-sm font-medium text-primary-700 hover:underline">
            View history
          </Link>
        </div>
        {recentAssignments.length === 0 ? (
          <div className="card-base p-12 text-center text-neutral-500 text-sm">
            No shifts awarded or swapped yet.
          </div>
        ) : (
          <ul className="card-base divide-y divide-neutral-100 overflow-hidden">
            {recentAssignments.map(({ shift, createdAt }) => (
              <AssignedRow
                key={shift.id}
                shift={shift as ShiftWithRelations}
                assignedAt={createdAt}
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/** "Sun, Dec 20" on phones, "Sunday, December 20" from sm up. */
function ShortDay({ date }: { date: Date }) {
  return (
    <>
      <span className="sm:hidden">
        {hospitalWeekday(date)}, {hospitalMonthDay(date)}
      </span>
      <span className="hidden sm:inline">{formatCalendarDay(date)}</span>
    </>
  );
}

type OpenShift = {
  id: string;
  roleNeeded: string;
  startsAt: Date;
  endsAt: Date;
  department: { name: string; iconKey: string };
  campaign: Parameters<typeof cascadeSummary>[0];
  _count: { bids: number };
};

function OpenShiftRow({ shift, now }: { shift: OpenShift; now: Date }) {
  const Icon = getDepartmentIcon(shift.department.iconKey);
  const cascade = cascadeSummary(shift.campaign, now);
  const bids = shift._count.bids;
  return (
    <li>
      <Link
        href={`/admin/shifts/${shift.id}`}
        className="grid grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,1.7fr)_minmax(0,0.8fr)_minmax(0,1.3fr)_5rem_1rem] items-center gap-x-4 gap-y-2 px-4 py-3 hover:bg-neutral-50/60 transition-colors"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-primary-50 flex items-center justify-center shrink-0">
            <Icon className="w-4 h-4 text-primary-700" aria-hidden />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-neutral-900 sm:truncate">
              {shift.department.name}{" "}
              <span className="block sm:inline sm:ml-1.5 font-normal text-neutral-500">{shift.roleNeeded}</span>
            </p>
            <p className="text-xs text-neutral-500 tabular-nums">
              <ShortDay date={shift.startsAt} />,{" "}
              <span className="whitespace-nowrap">{formatShiftRange(shift.startsAt, shift.endsAt)}</span>
              <span className="md:hidden">, {startsIn(shift.startsAt, now)}</span>
            </p>
          </div>
        </div>
        <p className="hidden md:block text-sm text-neutral-700 tabular-nums">{startsIn(shift.startsAt, now)}</p>
        <div className="col-span-2 md:col-span-1 flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0 pl-12 md:pl-0">
          <span className={cn("inline-flex rounded-full border px-2.5 py-0.5 text-xs font-medium", CASCADE_STYLE[cascade.state])}>
            {cascade.label}
          </span>
          {cascade.until && (
            <span className="text-xs text-neutral-500 tabular-nums">
              {cascade.state === "scheduled"
                ? "sends"
                : cascade.until > now
                  ? "window ends"
                  : "window ended"}{" "}
              {hospitalTime(cascade.until)}
            </span>
          )}
        </div>
        <p
          className={cn(
            "row-start-1 col-start-2 md:row-start-auto md:col-start-auto text-sm text-right tabular-nums",
            bids > 0 ? "font-semibold text-primary-800" : "text-neutral-500"
          )}
        >
          {bids} bid{bids !== 1 ? "s" : ""}
        </p>
        <ChevronRight className="hidden md:block w-4 h-4 text-neutral-400" aria-hidden />
      </Link>
    </li>
  );
}

function AssignedRow({ shift, assignedAt }: { shift: ShiftWithRelations; assignedAt: Date }) {
  const Icon = getDepartmentIcon(shift.department.iconKey);
  return (
    <li>
      <Link
        href={`/admin/shifts/${shift.id}`}
        className="flex items-center gap-3 px-4 py-3 hover:bg-neutral-50/60 transition-colors"
      >
        <div className="w-9 h-9 rounded-lg bg-primary-50 flex items-center justify-center shrink-0">
          <Icon className="w-4 h-4 text-primary-700" aria-hidden />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-neutral-900 sm:truncate">
            {shift.department.name}{" "}
              <span className="block sm:inline sm:ml-1.5 font-normal text-neutral-500">{shift.roleNeeded}</span>
          </p>
          <p className="text-xs text-neutral-500 tabular-nums">
            <ShortDay date={shift.startsAt} />,{" "}
            <span className="whitespace-nowrap">{formatShiftRange(shift.startsAt, shift.endsAt)}</span>
          </p>
          <p className="text-xs text-neutral-500">
            <span className="sm:hidden">{shift.assignedWorker?.name}, </span>
            <span className="sm:hidden">assigned</span>
            <span className="hidden sm:inline">Assigned</span>{" "}
            <time dateTime={assignedAt.toISOString()} title={formatDateTime(assignedAt)}>
              {formatRelative(assignedAt)}
            </time>
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Avatar name={shift.assignedWorker?.name ?? "?"} size="sm" src={shift.assignedWorker?.image ?? undefined} />
          <span className="hidden sm:inline text-sm font-medium text-neutral-900">{shift.assignedWorker?.name}</span>
        </div>
        <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" aria-hidden />
      </Link>
    </li>
  );
}
