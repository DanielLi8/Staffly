import Link from "next/link";
import { redirect } from "next/navigation";
import { actorFromSession, getSession } from "@/lib/auth";
import { canManageShifts, managedDepartmentWhere } from "@/lib/authz";
import { db } from "@/lib/db";
import { planPeriodLabel } from "@/lib/schedule-planner/period";
import { getDepartmentIcon } from "@/lib/department-icons";
import { ROSTER_ROLES } from "@/lib/roles/access-role";

export const metadata = { title: "Schedule Planner – Staffly" };

/** `/admin/schedule-planner` - pick a unit to build its upcoming schedule. */
export default async function SchedulePlannerIndexPage() {
  const session = await getSession();
  if (!session || !canManageShifts(session.user.role)) redirect("/");

  const departments = await db.department.findMany({
    where: managedDepartmentWhere(actorFromSession(session)),
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      code: true,
      iconKey: true,
      schedulePlans: { where: { status: "DRAFT" }, select: { firstMonth: true, lastMonth: true } },
      _count: { select: { memberships: { where: { user: { role: { in: ROSTER_ROLES } } } } } },
    },
  });

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="page-title">Schedule Planner</h1>
        <p className="mt-1 max-w-xl text-sm text-neutral-500">
          Build a unit&apos;s next schedule from everyone&apos;s rotation, add part-time staff, then publish it.
        </p>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2">
        {departments.map((d) => {
          const Icon = getDepartmentIcon(d.iconKey);
          const [draft] = d.schedulePlans;
          const staff = d._count.memberships;
          return (
            <li key={d.id}>
              <Link
                href={`/admin/departments/${d.id}/planner`}
                className="card-base flex items-center gap-3 p-4 transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
              >
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-primary-100 bg-primary-50">
                  <Icon className="h-5 w-5 text-primary-700" aria-hidden />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-neutral-900">{d.name}</p>
                  <p className="text-xs text-neutral-500">
                    {d.code}, {staff === 1 ? "1 person" : `${staff} people`} on the roster
                  </p>
                  {draft && <p className="text-xs font-medium text-primary-700">Draft: {planPeriodLabel(draft)}</p>}
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
