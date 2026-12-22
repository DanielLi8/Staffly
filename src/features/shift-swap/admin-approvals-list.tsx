"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { formatRelative } from "@/lib/utils";
import {
  approveShiftSwapRequest,
  denyShiftSwapRequest,
  type PendingShiftSwapApproval,
  type SwapReceiverWorkload,
} from "@/app/actions/shift-swap-approvals";
import { personWarningKey } from "@/lib/schedule-rules/workload";
import { DENIAL_REASON_MAX, checkDenialReason } from "@/lib/shift-swap/denial-reason";
import { SWAP_KIND_LABEL, SwapShiftLines } from "@/features/shift-swap/swap-summary";
import { PayPeriodHours, WorkloadIssues } from "@/features/workload/workload-notice";

/**
 * Manager approve/deny queue: PENDING_APPROVAL requests the target colleague
 * has already accepted. Approving is the only action anywhere in the
 * pipeline that reassigns `Shift.assignedWorkerId`.
 *
 * Each request shows the pay-period hours of everyone who would receive a
 * shift, and any rest or overtime warnings. Approving with warnings takes a
 * second, explicit "Approve anyway". Denying opens a required reason, which is
 * sent to both people.
 */
export function AdminApprovalsList({ requests }: { requests: PendingShiftSwapApproval[] }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [denyId, setDenyId] = useState<string | null>(null);
  /** What the server saw at approval time, when it differs from what loaded. */
  const [freshReceivers, setFreshReceivers] = useState<Record<string, SwapReceiverWorkload[]>>({});
  const [isPending, startTransition] = useTransition();

  const receiversOf = (r: PendingShiftSwapApproval) => freshReceivers[r.id] ?? r.receivers;
  const hasWarnings = (r: PendingShiftSwapApproval) => receiversOf(r).some((x) => x.check.warnings.length > 0);
  const isBlocked = (r: PendingShiftSwapApproval) => r.disciplineMismatch !== null || receiversOf(r).some((x) => x.check.blocks.length > 0);

  function approve(r: PendingShiftSwapApproval) {
    const id = r.id;
    if (hasWarnings(r) && confirmId !== id) {
      setConfirmId(id);
      return;
    }
    setError(null);
    setPendingId(id);
    startTransition(async () => {
      const confirmed = receiversOf(r).flatMap((x) => x.check.warnings.map((w) => personWarningKey(x.userId, w)));
      const result = await approveShiftSwapRequest(id, confirmed);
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

  function deny(id: string, reason: string) {
    setError(null);
    setPendingId(id);
    startTransition(async () => {
      const result = await denyShiftSwapRequest(id, reason);
      setPendingId(null);
      setDenyId(null);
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
                {SWAP_KIND_LABEL[r.kind]}: {r.requesterName} → {r.targetName}
              </p>
              {r.respondedAt && (
                <span className="text-xs text-neutral-500">Accepted {formatRelative(r.respondedAt)}</span>
              )}
            </div>
            <SwapShiftLines request={r} />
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
            {r.disciplineMismatch && <p className="text-sm text-accent-700">{r.disciplineMismatch}</p>}
            {confirmId === r.id && (
              <p className="text-xs text-neutral-500">Approve despite the warnings?</p>
            )}
            {denyId === r.id ? (
              <DenyForm
                requestId={r.id}
                requesterName={r.requesterName}
                targetName={r.targetName}
                submitting={disabled}
                onSubmit={(reason) => deny(r.id, reason)}
                onCancel={() => setDenyId(null)}
              />
            ) : (
              <div className="flex gap-1.5">
                <Button
                  size="sm"
                  onClick={() => approve(r)}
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
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => {
                    setConfirmId(null);
                    setDenyId(r.id);
                  }}
                  disabled={disabled}
                >
                  Deny
                </Button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function DenyForm({
  requestId,
  requesterName,
  targetName,
  submitting,
  onSubmit,
  onCancel,
}: {
  requestId: string;
  requesterName: string;
  targetName: string;
  submitting: boolean;
  onSubmit: (reason: string) => void;
  onCancel: () => void;
}) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const id = `deny-reason-${requestId}`;

  useEffect(() => inputRef.current?.focus(), []);

  return (
    <form
      className="space-y-2 border-t border-neutral-100 pt-2.5"
      onSubmit={(e) => {
        e.preventDefault();
        const checked = checkDenialReason(reason);
        if (!checked.ok) {
          setError(checked.error);
          inputRef.current?.focus();
          return;
        }
        onSubmit(checked.reason);
      }}
    >
      <label htmlFor={id} className="block text-sm font-medium text-neutral-700">
        Reason for denying
      </label>
      <Textarea
        ref={inputRef}
        id={id}
        value={reason}
        onChange={(e) => {
          setReason(e.target.value);
          setError(null);
        }}
        maxLength={DENIAL_REASON_MAX}
        disabled={submitting}
        aria-required
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : `${id}-hint`}
        className={error ? "border-accent" : undefined}
      />
      {error && (
        <p id={`${id}-error`} role="alert" className="text-xs text-accent">
          {error}
        </p>
      )}
      <p id={`${id}-hint`} className="text-xs text-neutral-500">
        {requesterName} and {targetName} will both see this.
      </p>
      <div className="flex gap-1.5">
        <Button type="submit" size="sm" variant="danger" loading={submitting} disabled={submitting}>
          Deny request
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel} disabled={submitting}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
