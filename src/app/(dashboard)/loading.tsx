import { Skeleton } from "@/components/ui/skeleton";

/** Fallback while a dashboard page loads: a title, then a list of rows. */
export default function DashboardLoading() {
  return (
    <div className="space-y-8" role="status" aria-label="Loading">
      <Skeleton className="h-9 w-64" />
      <div className="space-y-3">
        <Skeleton className="h-5 w-48" />
        <div className="card-base divide-y divide-neutral-100">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="flex items-center gap-3 px-4 py-3">
              <Skeleton className="h-9 w-9 shrink-0" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-1/3" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
