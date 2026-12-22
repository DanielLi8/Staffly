import Link from "next/link";
import { redirect } from "next/navigation";
import { actorFromSession, getSession } from "@/lib/auth";
import { canManageShifts, managedDepartmentWhere } from "@/lib/authz";
import { db } from "@/lib/db";
import { getDepartmentIcon } from "@/lib/department-icons";
import { ROSTER_ROLES } from "@/lib/roles/access-role";

export const metadata = { title: "Unit Schedule – Staffly" };

/** `/admin/unit-schedule` - pick a unit to enter its monthly schedule. */
export default async function UnitScheduleIndexPage() {
  const session = await getSession();
  if (!session || !canManageShifts(session.user.role)) redirect("/");
  const actor = actorFromSession(session);

  const departments = await db.department.findMany({
    where: managedDepartmentWhere(actor),
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      code: true,
      iconKey: true,
      _count: { select: { memberships: { where: { user: { role: { in: ROSTER_ROLES } } } } } },
    },
  });

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="page-title">Unit Schedule</h1>
        <p className="mt-1 max-w-xl text-sm text-neutral-500">
          See a whole unit&apos;s month at once: who is scheduled, who is available, and how many RNs, RPNs and PSWs
          (health care aides) each day still needs.
        </p>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2">
        {departments.map((d) => {
          const Icon = getDepartmentIcon(d.iconKey);
          const staff = d._count.memberships;
          return (
            <li key={d.id}>
              <Link
                href={`/admin/departments/${d.id}/schedule`}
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
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
