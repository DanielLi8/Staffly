import { Skeleton } from "@/components/ui/skeleton";

/** Shift workbench placeholder: header, callout and bidders on the left, facts on the right. */
export default function ShiftDetailLoading() {
  return (
    <div className="space-y-6" role="status" aria-label="Loading shift">
      <Skeleton className="h-4 w-28" />
      <div className="space-y-2">
        <Skeleton className="h-9 w-2/3 max-w-xl" />
        <Skeleton className="h-4 w-48" />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        <div className="lg:col-span-2 space-y-6">
          <div className="card-base p-5 space-y-4">
            <Skeleton className="h-5 w-40" />
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-6">
              {Array.from({ length: 4 }, (_, i) => (
                <Skeleton key={i} className="h-10" />
              ))}
            </div>
            <Skeleton className="h-28" />
          </div>
          <div className="card-base p-5 space-y-3">
            <Skeleton className="h-5 w-32" />
            <Skeleton className="h-16" />
            <Skeleton className="h-16" />
          </div>
        </div>
        <div className="order-first lg:order-none card-base p-5 space-y-4">
          <Skeleton className="h-5 w-32" />
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-9" />
          ))}
        </div>
      </div>
    </div>
  );
}
