import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { rankBySeniority } from "@/lib/seniority";
import { findPosition } from "@/lib/staff/positions";
import { hospitalDateTime } from "@/lib/timezone";
import { SeniorityUpload } from "@/features/staff/seniority-upload";
import { ROSTER_ROLES } from "@/lib/roles/access-role";

export const metadata = { title: "Seniority List – Staffly" };

/** The order call-outs go out in, and the Excel upload that sets it. */
export default async function SeniorityPage() {
  const session = await getSession();
  if (!session || session.user.role !== "ADMIN") redirect("/worker/shifts");

  const [staff, lastUpload] = await Promise.all([
    db.user.findMany({
      where: { role: { in: ROSTER_ROLES }, deactivatedAt: null },
      select: { id: true, name: true, position: true, department: true, seniorityHours: true, seniorityRank: true, hireDate: true },
    }),
    db.auditLog.findFirst({
      where: { action: "STAFF_SENIORITY_UPLOADED" },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true, metadata: true },
    }),
  ]);
  const ranked = rankBySeniority(staff);
  const withoutHours = staff.filter((s) => s.seniorityHours === null).length;
  const fileName = (lastUpload?.metadata as { fileName?: string } | null)?.fileName;

  return (
    <div className="max-w-3xl space-y-6">
      <div className="space-y-4">
        <Link
          href="/admin/workers"
          className="inline-flex items-center gap-1.5 rounded-sm text-sm font-medium text-primary-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          All staff
        </Link>
        <div>
          <h1 className="page-title">Seniority list</h1>
          <p className="mt-0.5 text-sm text-neutral-500">
            Open shifts are offered to straight-time staff first, then overtime, with the most hours worked first in
            each group.
          </p>
        </div>
      </div>

      <SeniorityUpload />

      <section className="card-base overflow-hidden" aria-labelledby="current-order">
        <div className="border-b border-neutral-100 px-5 py-4">
          <h2 id="current-order" className="section-title">
            Current order
          </h2>
          <p className="mt-0.5 text-sm text-neutral-500">
            {lastUpload
              ? `Last changed ${hospitalDateTime(lastUpload.createdAt)}${fileName ? ` from ${fileName}` : ""}.`
              : "No list uploaded yet."}
            {withoutHours > 0 &&
              ` ${withoutHours} ${withoutHours === 1 ? "person has" : "people have"} no hours and rank last, by seniority rank and then hire date.`}
          </p>
        </div>
        <ol className="divide-y divide-neutral-100">
          {ranked.map((person, i) => (
            <li key={person.id} className="flex items-center gap-3 px-5 py-3 text-sm">
              <span className="w-8 shrink-0 text-right tabular-nums text-neutral-500">{i + 1}</span>
              <span className="min-w-0 flex-1">
                <Link href={`/admin/workers/${person.id}`} className="font-medium text-neutral-900 hover:text-primary-700 hover:underline">
                  {person.name}
                </Link>
                <span className="block text-xs text-neutral-500">
                  {[findPosition(person.position)?.label ?? person.position, person.department].filter(Boolean).join(", ")}
                </span>
              </span>
              <span className="shrink-0 tabular-nums text-neutral-700">
                {person.seniorityHours === null ? "No hours" : `${person.seniorityHours.toLocaleString("en-CA")} h`}
              </span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
