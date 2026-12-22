"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn, formatRelative } from "@/lib/utils";
import { assignWorker } from "@/app/actions/shifts";
import { hospitalDateTime } from "@/lib/timezone";
import { CheckCircle } from "lucide-react";
import type { DashboardBidder } from "@/lib/callout/dashboard";
import type { WorkloadIssue } from "@/lib/schedule-rules/workload";
import { PayPeriodHours, WorkloadIssues } from "@/features/workload/workload-notice";

interface BidderListProps {
  shiftId: string;
  /** Already in offer order: straight time by seniority, then overtime by seniority. */
  bidders: DashboardBidder[];
  shiftOpen: boolean;
}

/** How long a bid that arrived while the page was open keeps its "New" pill. */
export const NEW_BID_PILL_MS = 60_000;

/**
 * Bids that arrived after this list first rendered (via a live refresh), each
 * with when it showed up, plus a screen-reader announcement of the latest
 * arrivals. Bids present at first render are never "new".
 */
function useArrivedBids(bidders: DashboardBidder[]) {
  const seenRef = useRef<Set<string> | null>(null);
  const [arrivedAt, setArrivedAt] = useState<Map<string, number>>(() => new Map());
  const [announcement, setAnnouncement] = useState("");

  useEffect(() => {
    const seen = seenRef.current;
    if (!seen) {
      seenRef.current = new Set(bidders.map((b) => b.bidId));
      return;
    }
    const arrived = bidders.filter((b) => !seen.has(b.bidId));
    if (arrived.length === 0) return;
    arrived.forEach((b) => seen.add(b.bidId));
    const now = Date.now();
    setArrivedAt((prev) => {
      const next = new Map(prev);
      arrived.forEach((b) => next.set(b.bidId, now));
      return next;
    });
    setAnnouncement(
      arrived.length === 1
        ? `New bid from ${arrived[0].name}`
        : `New bids from ${arrived.map((b) => b.name).join(", ")}`
    );
  }, [bidders]);

  // Drop each pill once it has been up for NEW_BID_PILL_MS.
  useEffect(() => {
    if (arrivedAt.size === 0) return;
    const oldest = Math.min(...Array.from(arrivedAt.values()));
    const timer = setTimeout(
      () => {
        const cutoff = Date.now() - NEW_BID_PILL_MS;
        setArrivedAt((prev) => new Map(Array.from(prev).filter(([, at]) => at > cutoff)));
      },
      Math.max(0, oldest + NEW_BID_PILL_MS - Date.now())
    );
    return () => clearTimeout(timer);
  }, [arrivedAt]);

  return { isNew: (bidId: string) => arrivedAt.has(bidId), announcement };
}

export function BidderList({ shiftId, bidders, shiftOpen }: BidderListProps) {
  const [error, setError] = useState("");
  const [confirmId, setConfirmId] = useState<string | null>(null);
  /**
   * Warnings the server returned at award time that differ from what this
   * page showed (the worker's schedule changed since it loaded), by worker.
   */
  const [freshWarnings, setFreshWarnings] = useState<Record<string, WorkloadIssue[]>>({});
  /** Overtime bidders who agreed to straight time: whether to pay them that. */
  const [payStraight, setPayStraight] = useState(true);
  const [isPending, startTransition] = useTransition();
  const { isNew, announcement } = useArrivedBids(bidders);

  // Rendered in every state, empty included, and always as the first child of
  // the root fragment so React keeps the SAME node when the list goes from
  // empty to non-empty: a live region must already be in the DOM when its
  // text changes or screen readers may not announce it.
  const liveRegion = (
    <p role="status" className="sr-only">
      {announcement}
    </p>
  );

  if (bidders.length === 0) {
    return (
      <>
        {liveRegion}
        <p className="text-sm text-neutral-500 py-4">
          No bids have been submitted yet.
        </p>
      </>
    );
  }

  function warningsFor(bidder: DashboardBidder): WorkloadIssue[] {
    return freshWarnings[bidder.workerId] ?? bidder.workload.warnings;
  }

  /** Overtime for them, and they agreed on their bid to work it at straight time. */
  function canPayStraight(bidder: DashboardBidder): boolean {
    return bidder.workload.payType.payType === "OVERTIME" && bidder.straightTimeAgreedAt !== null;
  }

  function handleAssign(bidder: DashboardBidder) {
    const { workerId } = bidder;
    if (confirmId !== workerId) {
      setConfirmId(workerId);
      setPayStraight(true);
      return;
    }
    setError("");
    startTransition(async () => {
      try {
        const confirmed = warningsFor(bidder).map((w) => w.key);
        const result = await assignWorker(shiftId, workerId, confirmed, canPayStraight(bidder) && payStraight);
        if (result.ok) return;
        if (result.warnings) {
          // The schedule changed since the page loaded: show what the server
          // sees now and keep the confirm open so the admin can decide again.
          setFreshWarnings((prev) => ({ ...prev, [workerId]: result.warnings! }));
          setError(`${bidder.name}'s schedule changed. Check the warnings again before awarding.`);
          return;
        }
        setError(result.error);
        setConfirmId(null);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "Failed to assign worker.");
        setConfirmId(null);
      }
    });
  }

  return (
    <>
      {liveRegion}
      <div className="space-y-3">
        {error && (
          <div role="alert" className="px-4 py-3 bg-accent-50 border border-accent-200 rounded-md text-sm text-accent-700">
            {error}
          </div>
        )}

        <p className="text-xs text-neutral-500">
          Straight time first, then overtime, each by seniority. Hours add this shift to the
          bidder&rsquo;s pay period, and warnings flag a short turnaround or overtime before you award.
        </p>

        <div role="list" className="divide-y divide-neutral-100 border-y border-neutral-100">
          {bidders.map((bidder) => (
            <div
              key={bidder.bidId}
              role="listitem"
              className={cn(
                "flex flex-wrap sm:flex-nowrap items-start gap-3 px-1 py-4 rounded-lg transition-colors motion-reduce:transition-none",
                isNew(bidder.bidId) && "bg-primary-50/40"
              )}
            >
              <div className="flex w-12 flex-col items-center gap-1 flex-shrink-0">
                <Avatar name={bidder.name} size="md" />
                <span className="pill-muted" title="Place in the offer order">
                  #{bidder.offerPosition}
                </span>
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-neutral-900 text-sm">{bidder.name}</span>
                  {isNew(bidder.bidId) && (
                    <span className="inline-flex items-center rounded-full border border-primary-200 bg-primary-50 px-2 py-0.5 text-2xs font-semibold text-primary-800">
                      New
                    </span>
                  )}
                  {bidder.status === "SELECTED" && (
                    <span className="inline-flex items-center gap-1 text-xs text-green-700 bg-green-50 border border-green-200 rounded-full px-2 py-0.5">
                      <CheckCircle className="w-3 h-3" aria-hidden="true" />
                      Assigned
                    </span>
                  )}
                  {bidder.status === "NOT_SELECTED" && (
                    <Badge className="border-neutral-200 text-neutral-500 bg-neutral-50">Not selected</Badge>
                  )}
                  {bidder.durationScope === "PARTIAL" && (
                    <Badge className="border-sky-200 text-sky-700 bg-sky-50">Partial</Badge>
                  )}
                </div>
                <p className="text-xs text-neutral-500 mt-0.5">
                  {bidder.position}, {bidder.department}
                </p>
                {bidder.status === "SELECTED" && bidder.awardedPayType && (
                  <p className="mt-0.5 text-xs font-medium text-neutral-700">
                    {bidder.awardedPayType === "OVERTIME"
                      ? "Paid as overtime"
                      : canPayStraight(bidder)
                        ? "Paid at straight time by agreement"
                        : "Paid at straight time"}
                  </p>
                )}
                <PayPeriodHours check={bidder.workload} className="mt-1" />
                {bidder.status === "PENDING" && (
                  <WorkloadIssues
                    blocks={bidder.workload.blocks}
                    warnings={warningsFor(bidder)}
                    className="mt-1.5"
                  />
                )}
                {bidder.status === "PENDING" && canPayStraight(bidder) && (
                  <p className="mt-1.5 text-xs font-medium text-emerald-700">
                    Agreed to work this at straight time, {hospitalDateTime(bidder.straightTimeAgreedAt!)}
                  </p>
                )}
                {bidder.note && (
                  <p className="text-sm text-neutral-700 mt-2 italic leading-relaxed">
                    &ldquo;{bidder.note}&rdquo;
                  </p>
                )}
                <p className="text-xs text-neutral-500 mt-2">
                  Bid submitted {formatRelative(bidder.createdAt)}
                </p>
              </div>

              {shiftOpen && bidder.status === "PENDING" && bidder.workload.blocks.length === 0 && (
                <div className="flex-shrink-0 w-full pl-[3.75rem] sm:w-auto sm:pl-0">
                  {confirmId === bidder.workerId ? (
                    <div className="flex flex-col gap-1.5 items-start sm:items-end">
                      <p className="text-xs text-neutral-500 sm:text-right">
                        {warningsFor(bidder).length > 0 ? "Award despite the warnings?" : "Confirm selection?"}
                      </p>
                      {canPayStraight(bidder) && (
                        <label className="flex items-center gap-2 text-xs text-neutral-700">
                          <input
                            type="checkbox"
                            checked={payStraight}
                            onChange={(e) => setPayStraight(e.target.checked)}
                            disabled={isPending}
                            className="h-4 w-4 rounded border-neutral-300 text-primary-700 focus-visible:ring-2 focus-visible:ring-primary-500"
                          />
                          Pay at straight time, as they agreed
                        </label>
                      )}
                      <div className="flex gap-1.5">
                        <Button
                          size="sm"
                          onClick={() => handleAssign(bidder)}
                          loading={isPending}
                        >
                          {warningsFor(bidder).length > 0 ? "Award anyway" : "Confirm"}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setConfirmId(null)}
                          disabled={isPending}
                        >
                          Cancel
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => handleAssign(bidder)}
                      disabled={isPending}
                    >
                      Select
                    </Button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
