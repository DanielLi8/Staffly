/**
 * Titles and text of the Shift Swap / Giveaway in-app notifications. PURE.
 *
 * A giveaway is not a swap: the colleague takes the shift and gives nothing
 * back. Every notification names the kind it is about - QA found a giveaway
 * arriving as "Shift Swap Request ... give away their shift ... with you".
 */
import type { ShiftSwapKind } from "@prisma/client";

export type NotificationCopy = { title: string; message: string };

const KIND_TITLE: Record<ShiftSwapKind, string> = { SWAP: "Shift Swap", GIVEAWAY: "Shift Giveaway" };
const KIND_NOUN: Record<ShiftSwapKind, string> = { SWAP: "shift swap", GIVEAWAY: "shift giveaway" };

/** To the colleague a request was sent to. */
export function swapRequestReceivedCopy(opts: {
  kind: ShiftSwapKind;
  requesterName: string;
  shiftDateLabel: string;
  /** SWAP only: the colleague's own shift asked for in exchange. */
  receiveShiftDateLabel?: string | null;
}): NotificationCopy {
  if (opts.kind === "GIVEAWAY") {
    return {
      title: "Shift Giveaway Request",
      message: `${opts.requesterName} wants to give you their shift on ${opts.shiftDateLabel}.`,
    };
  }
  const exchange = opts.receiveShiftDateLabel ? ` for your shift on ${opts.receiveShiftDateLabel}` : "";
  return {
    title: "Shift Swap Request",
    message: `${opts.requesterName} wants to swap their shift on ${opts.shiftDateLabel}${exchange}.`,
  };
}

/** To the requester, once the colleague accepted. */
export function swapRequestAcceptedCopy(opts: {
  kind: ShiftSwapKind;
  targetName: string;
  shiftDateLabel: string;
}): NotificationCopy {
  return {
    title: `${KIND_TITLE[opts.kind]} Accepted`,
    message: `${opts.targetName} accepted your ${KIND_NOUN[opts.kind]} for the shift on ${opts.shiftDateLabel}. Waiting on manager approval.`,
  };
}

/** To the requester, once the colleague declined. */
export function swapRequestRejectedCopy(opts: {
  kind: ShiftSwapKind;
  targetName: string;
  shiftDateLabel: string;
}): NotificationCopy {
  return {
    title: `${KIND_TITLE[opts.kind]} Declined`,
    message: `${opts.targetName} declined your ${KIND_NOUN[opts.kind]} for the shift on ${opts.shiftDateLabel}.`,
  };
}

/** To every admin, once a request is waiting on approval. */
export function swapApprovalNeededCopy(opts: {
  kind: ShiftSwapKind;
  requesterName: string;
  targetName: string;
  shiftDateLabel: string;
}): NotificationCopy {
  return {
    title: `${KIND_TITLE[opts.kind]} Needs Approval`,
    message: `${KIND_TITLE[opts.kind]} from ${opts.requesterName} to ${opts.targetName} (shift on ${opts.shiftDateLabel}) was accepted and needs your approval.`,
  };
}

/** To both parties, once a manager decided. */
export function swapDecisionCopy(opts: {
  kind: ShiftSwapKind;
  approved: boolean;
  approverName: string;
  shiftDateLabel: string;
  /** Denials only: what the manager wrote. */
  denialReason?: string | null;
}): NotificationCopy {
  const reason = !opts.approved && opts.denialReason ? ` Reason: ${opts.denialReason}` : "";
  const outcome = opts.approved ? "approved" : "denied";
  return {
    title: `${KIND_TITLE[opts.kind]} ${opts.approved ? "Approved" : "Denied"}`,
    message: `The ${KIND_NOUN[opts.kind]} for the shift on ${opts.shiftDateLabel} was ${outcome} by ${opts.approverName}.${reason}`,
  };
}
