import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { getSession } from "@/lib/auth";
import { getDepartmentIcon } from "@/lib/department-icons";
import { loadPlanner } from "@/lib/schedule-planner/load";
import { SchedulePlanner } from "@/features/schedule-planner/schedule-planner";

export const metadata = { title: "Schedule Planner – Staffly" };

/**
 * `/admin/departments/[id]/planner?month=yyyy-MM` - build one unit's upcoming
 * schedule: set rotations, start a draft, fill the gaps, publish.
 */
export default async function SchedulePlannerPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { month?: string };
}) {
  const session = await getSession();
  if (!session || session.user.role !== "ADMIN") redirect("/worker");

  const view = await loadPlanner(params.id, searchParams.month);
  if (!view) notFound();
  const { department } = view.unit;

  const Icon = getDepartmentIcon(department.iconKey);
  return (
    <div className="space-y-5">
      <div className="space-y-3">
        <Link
          href="/admin/schedule-planner"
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
            <h1 className="page-title">{department.name} planner</h1>
            <p className="text-xs text-neutral-500">
              {[department.code, department.unitLabel && `Unit ${department.unitLabel}`]
                .filter(Boolean)
                .join(", ")}
            </p>
          </div>
        </div>
      </div>
      <SchedulePlanner view={view} />
    </div>
  );
}
