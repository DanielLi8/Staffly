/**
 * The `ShiftActivity` rows that keep every worker answer on record. A
 * `ShiftBid` is deleted when it is withdrawn and a `ShiftDecline` when the
 * worker later bids, so those tables only hold the latest answer; these rows
 * are the permanent log the call history reads. Written in the same
 * transaction as the answer itself, with the worker as the actor.
 */
import type { BidDurationScope } from "@prisma/client";
import { formatShiftRange } from "@/lib/utils";
import type { BidSource } from "./accept";

export const RESPONSE_ACTION = {
  BID: "BID_PLACED",
  WITHDREW: "BID_WITHDRAWN",
  DECLINED: "SHIFT_DECLINED",
} as const;

const VIA: Record<BidSource, string> = {
  IN_APP: "in the app",
  SMS: "by text",
  VOICE: "by phone",
};

export function bidDetails(input: {
  scope: BidDurationScope;
  source: BidSource;
  partialStartsAt: Date | null;
  partialEndsAt: Date | null;
}): string {
  const what =
    input.scope === "FULL"
      ? "Offered to work the full shift"
      : input.partialStartsAt && input.partialEndsAt
        ? `Offered to work ${formatShiftRange(input.partialStartsAt, input.partialEndsAt)}`
        : "Offered to work part of the shift";
  return `${what}, ${VIA[input.source]}.`;
}

export function declineDetails(source: BidSource, withdrewBid: boolean): string {
  return `Said no ${VIA[source]}${withdrewBid ? " and took back their earlier bid" : ""}.`;
}
