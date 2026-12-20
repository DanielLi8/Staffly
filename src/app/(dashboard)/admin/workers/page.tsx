import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { redirect } from "next/navigation";
import { Avatar } from "@/components/ui/avatar";
import { EmptyState } from "@/components/ui/empty-state";
import { Users, ShieldCheck } from "lucide-react";
import { toggleTeamLeadFormAction } from "./toggle-team-lead-action";

export const metadata = { title: "Workers – Staffly" };

export default async function AdminWorkersPage() {
  const session = await getSession();
  if (!session || session.user.role !== "ADMIN") redirect("/worker/shifts");

  const workers = await db.user.findMany({
    where: { role: "STAFF" },
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      email: true,
      department: true,
      position: true,
      isTeamLead: true,
      createdAt: true,
      _count: { select: { bids: true, assignedShifts: true } },
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="page-title">Workers</h1>
        <p className="text-sm text-neutral-500 mt-0.5">
          {workers.length} registered worker{workers.length !== 1 ? "s" : ""}
        </p>
      </div>

      {workers.length === 0 ? (
        <EmptyState icon={Users} title="No workers registered" description="Workers will appear here once they sign up." />
      ) : (
        <div className="card-base overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-neutral-200 bg-neutral-50/80 text-left text-2xs font-bold uppercase tracking-wider text-neutral-500">
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3 hidden md:table-cell">Role &amp; department</th>
                <th className="px-4 py-3 hidden sm:table-cell text-right">Bids</th>
                <th className="px-4 py-3 hidden sm:table-cell text-right">Assigned</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {workers.map((worker) => (
                <tr key={worker.id} className="hover:bg-neutral-50/50">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar name={worker.name} size="md" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-semibold text-neutral-900 leading-tight">{worker.name}</p>
                          {worker.isTeamLead && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-primary-50 text-primary-700 text-2xs font-bold uppercase tracking-wide px-2 py-0.5">
                              <ShieldCheck className="w-3 h-3" aria-hidden />
                              Team Lead
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-neutral-500 truncate">{worker.email}</p>
                        <p className="text-xs text-neutral-500 md:hidden">
                          {[worker.position, worker.department].filter(Boolean).join(" · ")}
                        </p>
                        <p className="text-xs text-neutral-500 sm:hidden tabular-nums">
                          {worker._count.bids} bid{worker._count.bids !== 1 ? "s" : ""} · {worker._count.assignedShifts}{" "}
                          assigned
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 hidden md:table-cell">
                    <p className="text-neutral-900">{worker.position ?? "—"}</p>
                    <p className="text-xs text-neutral-500">{worker.department ?? "—"}</p>
                  </td>
                  <td className="px-4 py-3 hidden sm:table-cell text-right tabular-nums text-neutral-700">
                    {worker._count.bids}
                  </td>
                  <td className="px-4 py-3 hidden sm:table-cell text-right tabular-nums text-neutral-700">
                    {worker._count.assignedShifts}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <form action={toggleTeamLeadFormAction}>
                      <input type="hidden" name="userId" value={worker.id} />
                      <input type="hidden" name="isTeamLead" value={(!worker.isTeamLead).toString()} />
                      <button
                        type="submit"
                        className="text-xs font-medium text-primary-700 hover:text-primary-800 hover:underline whitespace-nowrap"
                      >
                        {worker.isTeamLead ? "Remove Team Lead" : "Mark Team Lead"}
                      </button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
