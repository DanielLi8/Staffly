"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { formatShiftRange, formatRelative } from "@/lib/utils";
import { hospitalMonthDay, hospitalWeekday } from "@/lib/timezone";
import {
  approveShiftSwapRequest,
  denyShiftSwapRequest,
  type PendingShiftSwapApproval,
  type SwapReceiverWorkload,
} from "@/app/actions/shift-swap-approvals";
import { personWarningKey } from "@/lib/schedule-rules/workload";
import { PayPeriodHours, WorkloadIssues } from "@/features/workload/workload-notice";

const KIND_LABEL = { SWAP: "Shift Swap", GIVEAWAY: "Shift Giveaway" } as const;

/**
 * Manager approve/deny queue: PENDING_APPROVAL requests the target colleague
 * has already accepted. Approving is the only action anywhere in the
 * pipeline that reassigns `Shift.assignedWorkerId`.
 *
 * Each request shows the pay-period hours of everyone who would receive a
 * shift, and any rest or overtime warnings. Approving with warnings takes a
 * second, explicit "Approve anyway".
 */
export function AdminApprovalsList({ requests }: { requests: PendingShiftSwapApproval[] }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  /** What the server saw at approval time, when it differs from what loaded. */
  const [freshReceivers, setFreshReceivers] = useState<Record<string, SwapReceiverWorkload[]>>({});
  const [isPending, startTransition] = useTransition();

  const receiversOf = (r: PendingShiftSwapApproval) => freshReceivers[r.id] ?? r.receivers;
  const hasWarnings = (r: PendingShiftSwapApproval) => receiversOf(r).some((x) => x.check.warnings.length > 0);
  const isBlocked = (r: PendingShiftSwapApproval) => receiversOf(r).some((x) => x.check.blocks.length > 0);

  function handle(action: "approve" | "deny", r: PendingShiftSwapApproval) {
    const id = r.id;
    if (action === "approve" && hasWarnings(r) && confirmId !== id) {
      setConfirmId(id);
      return;
    }
    setError(null);
    setPendingId(id);
    startTransition(async () => {
      const confirmed = receiversOf(r).flatMap((x) => x.check.warnings.map((w) => personWarningKey(x.userId, w)));
      const result = await (action === "approve" ? approveShiftSwapRequest(id, confirmed) : denyShiftSwapRequest(id));
      setPendingId(null);
      if (!result.ok && "receivers" in result && result.receivers) {
        // A schedule changed since the page loaded: show the new warnings and ask again.
        setFreshReceivers((prev) => ({ ...prev, [id]: result.receivers! }));
        setConfirmId(id);
        setError("A schedule changed since this page loaded. Check the warnings again before approving.");
        return;
      }
      setConfirmId(null);
      // On failure too: the request was usually just decided by another admin,
      // so refresh it off the queue (the error stays up, see below).
      if (!result.ok) setError(result.error);
      router.refresh();
    });
  }

  return (
    <div className="space-y-3">
      {error && (
        <div role="alert" className="px-4 py-3 bg-accent-50 border border-accent-200 rounded-md text-sm text-accent-700">
          {error}
        </div>
      )}
      {requests.length === 0 && (
        <p className="text-sm text-neutral-500 py-4">No shift swap requests awaiting approval.</p>
      )}
      {requests.map((r) => {
        const disabled = isPending && pendingId === r.id;
        return (
          <div key={r.id} className="p-4 rounded-lg border border-neutral-200 bg-white space-y-2.5">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <p className="text-sm font-semibold text-neutral-900">
                {KIND_LABEL[r.kind]}: {r.requesterName} → {r.targetName}
              </p>
              {r.respondedAt && (
                <span className="text-xs text-neutral-500">Accepted {formatRelative(r.respondedAt)}</span>
              )}
            </div>
            <div className="text-xs text-neutral-500 space-y-1">
              <p>
                {r.requesterName} gives up: {hospitalWeekday(r.giveShift.startsAt)}, {hospitalMonthDay(r.giveShift.startsAt)},{" "}
                {formatShiftRange(r.giveShift.startsAt, r.giveShift.endsAt)}, {r.giveShift.departmentName} ({r.giveShift.roleNeeded})
              </p>
              {r.receiveShift && (
                <p>
                  {r.targetName} gives up: {hospitalWeekday(r.receiveShift.startsAt)}, {hospitalMonthDay(r.receiveShift.startsAt)},{" "}
                  {formatShiftRange(r.receiveShift.startsAt, r.receiveShift.endsAt)}
                </p>
              )}
            </div>
            <div className="space-y-2 border-t border-neutral-100 pt-2.5">
              {receiversOf(r).map((receiver) => (
                <div key={receiver.userId}>
                  <PayPeriodHours check={receiver.check} prefix={`${receiver.name}, pay period`} />
                  <WorkloadIssues
                    blocks={receiver.check.blocks}
                    warnings={receiver.check.warnings}
                    className="mt-1"
                  />
                </div>
              ))}
            </div>
            {confirmId === r.id && (
              <p className="text-xs text-neutral-500">Approve despite the warnings?</p>
            )}
            <div className="flex gap-1.5">
              <Button
                size="sm"
                onClick={() => handle("approve", r)}
                disabled={disabled || isBlocked(r)}
                loading={disabled}
              >
                {confirmId === r.id ? "Approve anyway" : "Approve"}
              </Button>
              {confirmId === r.id && (
                <Button size="sm" variant="outline" onClick={() => setConfirmId(null)} disabled={disabled}>
                  Cancel
                </Button>
              )}
              <Button size="sm" variant="danger" onClick={() => handle("deny", r)} disabled={disabled}>
                Deny
              </Button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
