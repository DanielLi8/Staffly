/**
 * What a "New Shift Available" notification should say NOW. PURE.
 *
 * The notification row is written once, when the callout goes out, and says
 * the shift "is available". Once it is awarded, cancelled or over, that is no
 * longer true (QA: the bell kept offering filled shifts). Rather than rewrite
 * every recipient's row on each award (a write per worker, on the award's
 * contested path), the bell reads the shift's live state and this decides
 * how to present it. The rule for "still open" is `bidAcceptance`, the same
 * one the bid form and every accept channel use.
 */
import type { ShiftStatus } from "@prisma/client";
import { bidAcceptance } from "@/lib/shifts/bid-window";

export type NewShiftLiveState = {
  status: ShiftStatus;
  endsAt: Date | string;
  /** The viewer is the one it was awarded to. */
  assignedToViewer: boolean;
};

export type NewShiftNotificationView =
  | { open: true }
  | { open: false; title: string; note: string };

export function newShiftNotificationView(
  shift: NewShiftLiveState,
  now: Date = new Date()
): NewShiftNotificationView {
  const acceptance = bidAcceptance({ status: shift.status, endsAt: new Date(shift.endsAt) }, now);
  if (acceptance.open) return { open: true };
  if (shift.status === "ASSIGNED" && shift.assignedToViewer) {
    return { open: false, title: "Shift Filled", note: "You were assigned this shift." };
  }
  switch (shift.status) {
    case "ASSIGNED":
      return { open: false, title: "Shift Filled", note: "This shift has been filled." };
    case "CANCELLED":
      return { open: false, title: "Shift Cancelled", note: "This shift was cancelled." };
    default:
      return { open: false, title: "Shift Closed", note: "This shift is no longer open for bids." };
  }
}
