import Link from "next/link";
import { ChevronRight, Plus } from "lucide-react";
import { ShiftCard } from "@/features/shifts/shift-card";
import { getSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { redirect } from "next/navigation";
import { Avatar } from "@/components/ui/avatar";
import { formatCalendarDay, formatShiftRange } from "@/lib/utils";
import { getDepartmentIcon } from "@/lib/department-icons";
import { shiftCardInclude } from "@/lib/shift-include";
import type { ShiftWithRelations } from "@/types";

export const metadata = { title: "Staffing Overview – Staffly" };

export default async function AdminDashboardPage() {
  const session = await getSession();
  if (!session || session.user.role !== "ADMIN") redirect("/worker/shifts");

  const [openShifts, assignedShifts] = await Promise.all([
    db.shift.findMany({
      where: { status: "OPEN" },
      orderBy: { startsAt: "asc" },
      take: 8,
      include: shiftCardInclude,
    }),
    db.shift.findMany({
      where: { status: "ASSIGNED" },
      orderBy: { updatedAt: "desc" },
      take: 6,
      include: shiftCardInclude,
    }),
  ]);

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

      <section>
        <div className="flex items-center justify-between mb-4">
          <h2 className="section-title">Open Shifts</h2>
        </div>
        {openShifts.length === 0 ? (
          <div className="card-base p-12 text-center text-neutral-500 text-sm">
            No open shifts. Create one to notify staff.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {openShifts.map((shift) => (
              <ShiftCard key={shift.id} shift={shift as ShiftWithRelations} href={`/admin/shifts/${shift.id}`} showBidCount />
            ))}
          </div>
        )}
      </section>

      <section>
        <div className="flex items-center justify-between mb-4">
          <h2 className="section-title">Recently Assigned</h2>
          <Link href="/admin/shifts?status=ASSIGNED" className="text-sm font-medium text-primary-700 hover:underline">
            View History
          </Link>
        </div>
        {assignedShifts.length === 0 ? (
          <div className="card-base p-12 text-center text-neutral-500 text-sm">
            No assigned shifts yet.
          </div>
        ) : (
          <ul className="card-base divide-y divide-neutral-100 overflow-hidden">
            {assignedShifts.map((shift) => (
              <AssignedRow key={shift.id} shift={shift as ShiftWithRelations} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function AssignedRow({ shift }: { shift: ShiftWithRelations }) {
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
          <p className="text-sm font-semibold text-neutral-900 truncate">
            {shift.department.name} <span className="ml-1.5 font-normal text-neutral-500">{shift.roleNeeded}</span>
          </p>
          <p className="text-xs text-neutral-500 tabular-nums">
            {formatCalendarDay(shift.startsAt)}, {formatShiftRange(shift.startsAt, shift.endsAt)}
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
