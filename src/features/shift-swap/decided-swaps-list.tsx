import type { DecidedShiftSwap } from "@/app/actions/shift-swap-approvals";
import { cn, formatDateTime } from "@/lib/utils";
import { SWAP_KIND_LABEL, SwapShiftLines } from "@/features/shift-swap/swap-summary";

/** Read-only record of the swaps and giveaways managers approved or denied, with the reason for each denial. */
export function DecidedSwapsList({ requests }: { requests: DecidedShiftSwap[] }) {
  if (requests.length === 0) {
    return <p className="text-sm text-neutral-500 py-4">No swaps or giveaways have been decided yet.</p>;
  }
  return (
    <ul className="divide-y divide-neutral-100">
      {requests.map((r) => (
        <li key={r.id} className="space-y-2 py-4 first:pt-0 last:pb-0">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <p className="text-sm font-semibold text-neutral-900">
              {SWAP_KIND_LABEL[r.kind]}: {r.requesterName} → {r.targetName}
            </p>
            <span
              className={cn(
                "rounded-full border px-2.5 py-0.5 text-2xs font-medium",
                r.approved
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : "border-neutral-200 bg-neutral-100 text-neutral-700"
              )}
            >
              {r.approved ? "Approved" : "Denied"}
            </span>
          </div>
          <SwapShiftLines request={r} />
          {!r.approved && (
            <p className="text-sm text-neutral-700 whitespace-pre-line break-words">
              {r.denialReason ? `Reason: ${r.denialReason}` : "No reason recorded."}
            </p>
          )}
          {r.decidedAt && (
            <p className="text-xs text-neutral-500">
              {r.approved ? "Approved" : "Denied"}
              {r.decidedByName ? ` by ${r.decidedByName}` : ""}, {formatDateTime(r.decidedAt)}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}
