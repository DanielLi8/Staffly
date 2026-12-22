/** How a sick call or callout ended up, in one line. Pure (`now` is an input). */
import type { ShiftStatus, SickCallStatus } from "@prisma/client";

/** Drives the pill color only; the label always says it in words. */
export type OutcomeTone = "covered" | "active" | "attention" | "unfilled" | "neutral";

export interface Outcome {
  label: string;
  tone: OutcomeTone;
}

export interface CalloutShiftState {
  status: ShiftStatus;
  endsAt: Date;
  /** Who holds the shift now. */
  assignedName: string | null;
  /** Who held it and then called in sick themselves. */
  sickName: string | null;
}

export function calloutOutcome(shift: CalloutShiftState, now: Date): Outcome {
  switch (shift.status) {
    case "ASSIGNED":
      return { label: shift.assignedName ? `Covered by ${shift.assignedName}` : "Covered", tone: "covered" };
    case "SICK_CALL":
      return {
        label: shift.sickName ? `${shift.sickName} took it, then called in sick` : "Filled, then called in sick",
        tone: "attention",
      };
    case "CANCELLED":
      return { label: "Cancelled", tone: "neutral" };
    case "CLOSED":
      return { label: "Closed", tone: "neutral" };
    case "OPEN":
      return shift.endsAt > now
        ? { label: "Still looking for cover", tone: "active" }
        : { label: "Not filled", tone: "unfilled" };
  }
}

export function sickCallOutcome(
  sickCall: { status: SickCallStatus; shiftEndsAt: Date; cover: CalloutShiftState | null },
  now: Date
): Outcome {
  switch (sickCall.status) {
    case "PENDING":
      return sickCall.shiftEndsAt > now
        ? { label: "Cover not decided yet", tone: "attention" }
        : { label: "Shift ended with no cover decision", tone: "unfilled" };
    case "LEFT_UNCOVERED":
      return { label: "Left uncovered", tone: "neutral" };
    case "COVER_POSTED":
      return sickCall.cover ? calloutOutcome(sickCall.cover, now) : { label: "Cover callout posted", tone: "neutral" };
  }
}
