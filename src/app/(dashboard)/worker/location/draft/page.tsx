import Link from "next/link";
import { redirect } from "next/navigation";
import { CalendarClock, ChevronLeft, ShieldCheck } from "lucide-react";
import { actorFromSession, getSession } from "@/lib/auth";
import { draftViewerDepartmentWhere } from "@/lib/authz";
import { db } from "@/lib/db";
import { cn } from "@/lib/utils";
import { EmptyState } from "@/components/ui/empty-state";
import { loadDraftPreview } from "@/lib/schedule-planner/load";
import { DraftView } from "@/features/schedule-planner/draft-view";

export const metadata = { title: "Draft Schedule – Staffly" };

const PATH = "/worker/location/draft";

/**
 * `/worker/location/draft?dept=&period=yyyy-MM-dd` (or `&month=yyyy-MM`) - a unit clerk's read-only look
 * at their unit's draft schedule. It sits under `/worker/location` because that
 * is the only area a clerk may open; nurses can reach the URL too, so the role
 * check here is what keeps a draft private until it is published.
 */
export default async function DraftSchedulePage({ searchParams }: { searchParams: { dept?: string; period?: string; month?: string } }) {
  const session = await getSession();
  if (!session) redirect("/login");
  if (session.user.role !== "UNIT_CLERK") redirect("/");

  const departments = await db.department.findMany({
    where: draftViewerDepartmentWhere(actorFromSession(session)),
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: { id: true, name: true },
  });
  const selected = departments.find((d) => d.id === searchParams.dept) ?? departments[0];
  if (!selected) redirect("/worker/location");
  const preview = await loadDraftPreview(selected.id, searchParams);

  return (
    <div className="space-y-5">
      <div className="space-y-3">
        <Link
          href={`/worker/location?dept=${selected.id}`}
          className="-ml-1 inline-flex items-center gap-1 rounded-md px-1 text-sm font-medium text-primary-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden />
          Current schedule
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="page-title">{selected.name} draft schedule</h1>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-neutral-200 bg-neutral-100 px-3 py-1 text-xs font-medium text-neutral-600">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
            Read-only
          </span>
        </div>
      </div>

      {departments.length > 1 && (
        <nav aria-label="Department" className="inline-flex flex-wrap gap-0.5 rounded-full border border-neutral-200 bg-neutral-100 p-0.5">
          {departments.map((d) => (
            <Link
              key={d.id}
              href={`${PATH}?dept=${d.id}`}
              aria-current={d.id === selected.id ? "page" : undefined}
              className={cn(
                "inline-flex h-10 items-center whitespace-nowrap rounded-full px-4 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500",
                d.id === selected.id ? "bg-white text-primary-900 shadow-sm" : "text-neutral-600 hover:text-neutral-800"
              )}
            >
              {d.name}
            </Link>
          ))}
        </nav>
      )}

      {preview ? (
        <DraftView preview={preview} hrefBase={`${PATH}?dept=${selected.id}&`} />
      ) : (
        <div className="card-base">
          <EmptyState
            icon={CalendarClock}
            title="No draft right now"
            description="When a scheduler or manager starts this unit's next schedule, you can follow it here."
          />
        </div>
      )}
    </div>
  );
}
