import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { actorFromSession, getSession } from "@/lib/auth";
import { canManageShifts } from "@/lib/authz";
import { managesDepartment } from "@/lib/authz/managed-departments";
import { getDepartmentIcon } from "@/lib/department-icons";
import { hospitalDate } from "@/lib/timezone";
import { loadUnitSchedule } from "@/lib/unit-schedule/load";
import { parseMonthKey } from "@/lib/unit-schedule/month";
import { UnitScheduleEntry } from "@/features/unit-schedule/unit-schedule-entry";

export const metadata = { title: "Unit Schedule – Staffly" };

/**
 * `/admin/departments/[id]/schedule?month=yyyy-MM` - the monthly schedule
 * entry grid for one unit: nurses down the side, days across, shifts placed
 * straight into the cells, and the needed-vs-scheduled count per role below.
 * An ADMIN for any unit, a MANAGER for the units they manage. Only an ADMIN
 * changes how many people a day needs.
 */
export default async function UnitSchedulePage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { month?: string };
}) {
  const session = await getSession();
  if (!session || !canManageShifts(session.user.role)) redirect("/");
  const actor = actorFromSession(session);

  if (!(await managesDepartment(actor, params.id))) notFound();

  const month = parseMonthKey(searchParams.month, hospitalDate(new Date()));
  const view = await loadUnitSchedule(params.id, month);
  if (!view) notFound();

  const Icon = getDepartmentIcon(view.department.iconKey);
  return (
    <div className="space-y-5">
      <div className="space-y-3">
        <Link
          href="/admin/unit-schedule"
          className="-ml-1 inline-flex items-center gap-1 rounded-md px-1 text-sm font-medium text-primary-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden />
          All units
        </Link>
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-primary-100 bg-primary-50">
            <Icon className="h-5 w-5 text-primary-700" aria-hidden />
          </div>
          <div className="min-w-0">
            <h1 className="page-title">{view.department.name} schedule</h1>
            <p className="text-xs text-neutral-500">
              {[view.department.code, view.department.unitLabel && `Unit ${view.department.unitLabel}`]
                .filter(Boolean)
                .join(", ")}
            </p>
          </div>
        </div>
      </div>
      <UnitScheduleEntry view={view} canEditNeeds={actor.role === "ADMIN"} />
    </div>
  );
}
